import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import StripeCheckoutClient from "./stripe-checkout-client.js";

type Row = Record<string, any>;
type Slot = { start: string; end: string };
type Store = (path: string, init?: RequestInit) => Promise<unknown>;

const SOURCE = "tweed_south_pt";
const MARKER = "balance_tweed_intro_v1";
const OFFERS = {
    intro: { amount: 7500, count: 2, minutes: 45, key: "TWEED_PT_STRIPE_PRICE_ID", title: "Tweed South PT intro pack" },
    full: { amount: 12500, count: 1, minutes: 60, key: "TWEED_PT_FULL_PRICE_ID", title: "Tweed South coaching session" },
    followup: { amount: 9000, count: 1, minutes: 45, key: "TWEED_PT_FOLLOWUP_PRICE_ID", title: "Tweed South follow-up PT" },
} as const;
type Offer = keyof typeof OFFERS;
const countFor = (offer: Offer, value: unknown) => (offer === "followup" || offer === "full") && value === 2 ? 2 : OFFERS[offer].count;
const quantityFor = (offer: Offer, count: number) => offer === "followup" ? count : 1;
const amountFor = (offer: Offer, count: number) => OFFERS[offer].amount * quantityFor(offer, count)
    + (offer === "full" && count === 2 ? OFFERS.followup.amount : 0);
const labelFor = (offer: Offer, count: number) => offer === "full" && count === 2 ? OFFERS.full.title + " plus follow-up" : OFFERS[offer].title;
const pickOffer = (value: unknown): Offer | null => typeof value === "string" && Object.hasOwn(OFFERS, value) ? value as Offer : null;
const ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const SID = /^cs_(?:test|live)_[a-zA-Z0-9]+$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LOCATION = "Snap Fitness Tweed South, Tweed City Shopping Centre, Shop 311, 54 Minjungbal Drive, Tweed Heads South NSW";
const json = (body: Row, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
const clean = (s: unknown, max: number) => typeof s === "string" ? s.trim().slice(0, max) : "";
const nowIso = () => new Date().toISOString();
const endBuffer = (slot: Slot) => new Date(Date.parse(slot.end) + 15 * 60000).toISOString();
const dateLabel = (when: string) => new Intl.DateTimeFormat("en-AU", { dateStyle: "full", timeStyle: "short", timeZone: "Australia/Sydney" }).format(new Date(when));

export function createTweedCheckout(deps: {
    env: (name: string) => string;
    origin: () => string;
    store: Store;
    slots: (offer: Offer) => Promise<{ calendarConnected: boolean; slots: Slot[] }>;
    calendar: () => Promise<{ token: string; id: string }>;
}) {
    const { env, origin, store } = deps;
    const priceId = (offer: Offer) => env(OFFERS[offer].key);
    async function enabled(offer: Offer = "intro") {
        if (!/^price_[a-zA-Z0-9]+$/.test(priceId(offer)) || !env("STRIPE_SECRET_KEY") || !env("STRIPE_WEBHOOK_SECRET")
            || !env("RESEND_API_KEY") || !env("BOOKING_EMAIL_FROM") || !EMAIL.test(env("BOOKING_NOTIFY_EMAIL"))) return false;
        try {
            return await store("rpc/tweed_booking_reservation_guard_ready", { method: "POST", body: "{}" }) === true;
        } catch { return false; }
    }
    const stripe = () => new StripeCheckoutClient(env("STRIPE_SECRET_KEY"), { apiVersion: "2026-11-18.endive" });
    const query = (key: string, id: string) => "balance_bookings?status=eq.confirmed&metadata->>source=eq." + SOURCE + "&metadata->>" + key + "=eq." + id;
    const rows = async (key: string, id: string) => await store(query(key, id) + "&order=starts_at.asc&limit=3") as Row[];
    const patch = async (path: string, body: Row) => await store(path, { method: "PATCH", body: JSON.stringify(body) }) as Row[];

    async function start(req: Request) {
        if (req.headers.get("origin") !== origin() || !req.headers.get("content-type")?.startsWith("application/json")) return json({ error: "invalid_request" }, 400);
        const raw = await req.text();
        if (raw.length > 2500) return json({ error: "invalid_request" }, 400);
        let input: Row;
        try { input = JSON.parse(raw); } catch { return json({ error: "invalid_request" }, 400); }
        if (!input || input.website) return json({ error: "invalid_request" }, 400);
        const offer = pickOffer(input.offer ?? "intro");
        if (!offer) return json({ error: "invalid_request" }, 400);
        if (input.frequency != null && input.frequency !== "once") return json({ error: "weekly_request_only" }, 409);
        if (!(await enabled(offer))) return json({ error: "booking_not_open" }, 409);
        const spec = OFFERS[offer];
        const name = clean(input.name, 120);
        const email = clean(input.email, 320).toLowerCase();
        const selected: string[] = Array.isArray(input.starts) ? input.starts : [];
        const count = countFor(offer, selected.length);
        if (!name || !EMAIL.test(email) || selected.length !== count || new Set(selected).size !== count || !selected.every(s => typeof s === "string" && s.length === 24)) return json({ error: "check_details" }, 400);
        const mixed = offer === "full" && count === 2;
        if (mixed && !(await enabled("followup"))) return json({ error: "booking_not_open" }, 409);
        const [availability, additional] = await Promise.all([deps.slots(offer), mixed ? deps.slots("followup") : Promise.resolve(null)]);
        if (!availability.calendarConnected || (mixed && !additional?.calendarConnected)) return json({ error: "calendar_unavailable" }, 503);
        const requested = [...selected].sort();
        const slots = requested.map((start, i) => (mixed && i === 1 ? additional! : availability).slots
            .find(s => s.start === start && Date.parse(s.start) > Date.now() + 45 * 60000));
        if (slots.some(s => !s)) return json({ error: "slot_taken" }, 409);
        const available = slots as Slot[];
        if (count === 2 && new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Sydney" }).format(new Date(available[0].start)) === new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Sydney" }).format(new Date(available[1].start))) return json({ error: "two_dates_required" }, 400);
        // Retrieve every configured SKU before reserving; mismatched amounts, subscriptions or taxes fail closed.
        const client = stripe();
        const lineItems = [{ price: priceId(offer), quantity: quantityFor(offer, count) }];
        if (mixed) lineItems.push({ price: priceId("followup"), quantity: 1 });
        const prices = await Promise.all(lineItems.map(item => client.prices.retrieve(item.price)));
        if (prices.some((price, i) => !price.active || price.type !== "one_time" || price.currency !== "aud"
            || price.unit_amount !== (i === 1 ? OFFERS.followup.amount : spec.amount) || price.tax_behavior !== "inclusive")) return json({ error: "booking_not_open" }, 503);
        const batch = randomUUID();
        const expires = Math.floor(Date.now() / 1000) + 32 * 60;
        const meta = { source: SOURCE, tweed_batch: batch, tweed_state: "held", tweed_expires: expires, tweed_price: priceId(offer), tweed_offer: offer, tweed_count: count };
        try {
            // A single DB statement reserves both starts or neither. Stored windows include the buffer.
            const held = await store("balance_bookings", { method: "POST", body: JSON.stringify(available.map(slot => ({
                name, email, starts_at: slot.start, ends_at: endBuffer(slot), timezone: "Australia/Sydney",
                status: "confirmed", metadata: meta, call_type: "phone",
            }))) }) as Row[];
            if (held.length !== count) throw Error("Tweed reservation was not created");
        } catch (error) {
            if ((error as Row).status === 409) return json({ error: "slot_taken" }, 409);
            throw error;
        }
        // No customer receives a payable URL until both rows are bound to this exact checkout ID.
        // The reconciler releases unbound rows only after the payment session itself must have expired.
        const checkout = await client.checkout.sessions.create({
            mode: "payment", line_items: lineItems,
            customer_email: email, expires_at: expires, client_reference_id: batch,
            integration_identifier: "balance_tweed_vpdxqkcm",
            excluded_payment_method_types: ["au_becs_debit"],
            automatic_tax: { enabled: true },
            adaptive_pricing: { enabled: false }, metadata: { purpose: MARKER, tweed_batch: batch },
            success_url: origin() + "/tweed-south#receipt=" + batch,
            cancel_url: origin() + "/tweed-south#cancelled",
        }, { idempotencyKey: "tweed-" + batch });
        if (!SID.test(checkout.id) || new URL(checkout.url).origin !== "https://checkout.stripe.com") throw Error("Invalid checkout destination");
        const persisted = await patch(query("tweed_batch", batch) + "&metadata->>tweed_state=eq.held", {
            metadata: { ...meta, tweed_checkout: checkout.id },
        });
        if (persisted.length !== count) throw Error("Tweed checkout could not be bound");
        return json({ checkoutUrl: checkout.url }, 201);
    }

    async function writeCalendarEvent(row: Row) {
        if (row.calendar_event_id) return;
        const { token, id } = await deps.calendar();
        if (!token) throw Error("Calendar is disconnected");
        const eventId = "ba1a" + String(row.id).replaceAll("-", "");
        const endpoint = "https://www.googleapis.com/calendar/v3/calendars/" + encodeURIComponent(id) + "/events";
        const headers = { Authorization: "Bearer " + token, "Content-Type": "application/json" };
        const plan = pickOffer(row.metadata?.tweed_offer) || "intro";
        const sessionMinutes = Math.round((Date.parse(row.ends_at) - Date.parse(row.starts_at)) / 60000) - 15;
        const spec = OFFERS[plan === "full" && sessionMinutes === 45 ? "followup" : plan];
        const sessionEnd = new Date(Date.parse(row.ends_at) - 15 * 60000).toISOString();
        // Keep the private transition buffer outside the customer’s training invitation.
        for (const [buffer, id] of [[true, eventId + "b"], [false, eventId]] as const) {
            const response = await fetch(endpoint + "?sendUpdates=" + (buffer ? "none" : "all"), {
                method: "POST", headers,
                body: JSON.stringify({
                    id, summary: buffer ? "PT buffer" : "Tweed South PT with " + clean(row.name, 120), location: LOCATION,
                    description: buffer ? "" : spec.title + " (" + spec.minutes + " minutes).\nMeet Shannon at the gym reception."
                        + (spec === OFFERS.full ? "\nShannon will arrange your separate 15-minute accountability check-in." : ""),
                    ...(buffer ? {} : { reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 10 }] } }),
                    start: { dateTime: buffer ? sessionEnd : row.starts_at, timeZone: "Australia/Sydney" },
                    end: { dateTime: buffer ? row.ends_at : sessionEnd, timeZone: "Australia/Sydney" },
                    transparency: "opaque", ...(buffer ? { visibility: "private" } : { attendees: [{ email: row.email }] }),
                }),
            });
            if (!response.ok) {
                if (response.status !== 409 || !(await fetch(endpoint + "/" + id, { headers })).ok) throw Error("Tweed calendar event failed");
            }
        }
        await patch("balance_bookings?id=eq." + row.id, { calendar_event_id: eventId });
    }

    function paymentMatches(session: Row, batch: string, checkoutId: string, amount: number) {
        return session.id === checkoutId && session.metadata?.purpose === MARKER && session.metadata?.tweed_batch === batch
            && session.client_reference_id === batch && session.mode === "payment" && session.amount_total === amount && session.currency === "aud";
    }

    async function sendOwnerNotice(bookings: Row[], batch: string, offer: Offer) {
        const first = bookings[0];
        const meta = first.metadata;
        if (meta.tweed_owner_notice || Date.parse(meta.tweed_paid_at) + 20 * 3600000 < Date.now()) return;
        const to = env("BOOKING_NOTIFY_EMAIL"), from = env("BOOKING_EMAIL_FROM"), key = env("RESEND_API_KEY");
        if (!EMAIL.test(to) || !from || !key) throw Error("Tweed booking alert is not configured");
        const result = await fetch("https://api.resend.com/emails", {
            method: "POST", headers: { Authorization: "Bearer " + key, "Content-Type": "application/json", "Idempotency-Key": "tweed-owner-" + batch },
            body: JSON.stringify({
                to: [to], from, subject: "Confirmed booking: " + labelFor(offer, bookings.length),
                text: labelFor(offer, bookings.length) + " for " + clean(first.name, 120) + (offer === "full" ? "\nArrange the 15-minute accountability check-in with this client." : "") + "\n\n" + bookings.map(b => dateLabel(b.starts_at)).join("\n") + "\nNSW local time. The sessions are in your Google Calendar.\n\n" + LOCATION,
            }),
        });
        if (!result.ok) throw Error("Tweed booking alert pending");
        await patch(query("tweed_batch", batch) + "&metadata->>tweed_state=eq.paid", { metadata: { ...meta, tweed_owner_notice: nowIso() } });
    }

    async function reconcile(batch: string, suppliedSession?: string) {
        const bookings = await rows("tweed_batch", batch);
        const meta = bookings[0]?.metadata;
        const offer = pickOffer(meta?.tweed_offer ?? "intro");
        if (!meta || !offer || bookings.length !== countFor(offer, meta.tweed_count)) return { status: "unavailable" };
        if (bookings.some(b => b.metadata.tweed_checkout !== meta.tweed_checkout || b.metadata.tweed_state !== meta.tweed_state)) throw Error("Mismatched Tweed rows");
        const path = query("tweed_batch", batch) + "&metadata->>tweed_state=eq.held";
        if (!meta.tweed_checkout) {
            if (Number(meta.tweed_expires) * 1000 + 10 * 60000 < Date.now()) await patch(path + "&metadata->>tweed_checkout=is.null", { status: "cancelled" });
            return { status: "pending" };
        }
        if (suppliedSession && suppliedSession !== meta.tweed_checkout) return { status: "unavailable" };
        if (meta.tweed_state === "held") {
            const session = await stripe().checkout.sessions.retrieve(meta.tweed_checkout);
            if (!paymentMatches(session, batch, meta.tweed_checkout, amountFor(offer, bookings.length))) throw Error("Invalid Tweed payment");
            if (session.status === "expired" && session.payment_status === "unpaid") {
                await patch(path, { status: "cancelled" });
                return { status: "expired" };
            }
            if (session.status !== "complete" || session.payment_status !== "paid") return { status: "pending" };
            const paid = await patch(path, { metadata: { ...meta, tweed_state: "paid", tweed_paid_at: nowIso() } });
            if (paid.length !== bookings.length) return { status: "pending" };
            for (const row of bookings) row.metadata = paid[0].metadata;
        } else if (meta.tweed_state !== "paid") {
            return { status: "unavailable" };
        }
        await Promise.all(bookings.map(writeCalendarEvent));
        await sendOwnerNotice(bookings, batch, offer);
        return { status: "booked", sessions: bookings.map(b => dateLabel(b.starts_at)) };
    }

    async function status(batch: string) {
        if (!ID.test(batch)) return json({ status: "unavailable" }, 404);
        // The return page does not fulfil the payment; it only displays durable webhook/worker results.
        const booked = await rows("tweed_batch", batch);
        const offer = pickOffer(booked[0]?.metadata?.tweed_offer ?? "intro");
        if (!offer || booked.length !== countFor(offer, booked[0]?.metadata?.tweed_count)) return json({ status: "unavailable" }, 404);
        return json(booked.every(b => b.metadata.tweed_state === "paid" && b.calendar_event_id)
            ? { status: "booked", sessions: booked.map(b => dateLabel(b.starts_at)) }
            : { status: "pending" });
    }

    async function webhook(req: Request) {
        const header = req.headers.get("stripe-signature") || "";
        const raw = await req.text();
        const time = Number(header.match(/(?:^|,)t=(\d+)(?:,|$)/)?.[1]);
        const secret = env("STRIPE_WEBHOOK_SECRET");
        if (!secret || !time || Math.abs(Date.now() / 1000 - time) > 300 || raw.length > 1024 * 1024) return json({ error: "invalid_signature" }, 400);
        const proof = createHmac("sha256", secret).update(time + "." + raw).digest();
        const valid = [...header.matchAll(/(?:^|,)v1=([0-9a-f]{64})(?=,|$)/g)].some((m) => timingSafeEqual(proof, Buffer.from(m[1], "hex")));
        if (!valid) return json({ error: "invalid_signature" }, 400);
        const event = JSON.parse(raw);
        const session = event.data?.object || {};
        const batch = session.metadata?.tweed_batch;
        if (!["checkout.session.completed", "checkout.session.async_payment_succeeded", "checkout.session.async_payment_failed", "checkout.session.expired"].includes(event.type)
            || session.metadata?.purpose !== MARKER || !ID.test(batch) || !SID.test(session.id)) return json({ ok: true });
        await reconcile(batch, session.id);
        return json({ ok: true });
    }

    async function recover() {
        if (!env("STRIPE_SECRET_KEY")) return;
        const records = await store("balance_bookings?select=metadata&status=eq.confirmed&metadata->>source=eq." + SOURCE
            + "&or=(metadata->>tweed_state.eq.held,and(metadata->>tweed_state.eq.paid,or(calendar_event_id.is.null,metadata->>tweed_owner_notice.is.null)))&starts_at=gt." + encodeURIComponent(nowIso()) + "&limit=50") as Row[];
        const ids = [...new Set(records.map(r => r.metadata?.tweed_batch))].filter(id => ID.test(id));
        for (let i = 0; i < ids.length; i += 4) {
            const outcomes = await Promise.allSettled(ids.slice(i, i + 4).map(batch => reconcile(batch)));
            if (outcomes.some(v => v.status === "rejected")) console.warn("[tweed] checkout reconciliation incomplete");
        }
    }
    return { enabled, start, status, webhook, recover };
}
