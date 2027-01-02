import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import StripeCheckoutClient from "./stripe-checkout-client.js";
import { normalizeSmsPhone } from "./booking-sms.mts";

type Row = Record<string, any>;
type Slot = { start: string; end: string };
type Store = (path: string, init?: RequestInit) => Promise<unknown>;

const SOURCE = "tweed_south_pt";
const REFERRALS = { snap_newsletter: "Snap Fitness newsletter" } as const;
type Referral = keyof typeof REFERRALS;
const pickReferral = (value: unknown): Referral | null =>
    typeof value === "string" && Object.hasOwn(REFERRALS, value) ? value as Referral : null;
const WEEKLY_TERMS = "tweed_12w_99_v2";
const ONBOARDING = 9900;
const MARKER = "balance_tweed_intro_v1";
const OFFERS = {
    intro: { amount: 7500, count: 2, minutes: 45, key: "TWEED_PT_STRIPE_PRICE_ID", title: "Tweed South PT intro pack" },
    full: { amount: 12500, count: 1, minutes: 45, key: "TWEED_PT_FULL_PRICE_ID", title: "Tweed South coaching session" },
    followup: { amount: 9000, count: 1, minutes: 45, key: "TWEED_PT_FOLLOWUP_PRICE_ID", title: "Tweed South follow-up PT" },
} as const;
type Offer = keyof typeof OFFERS;
const countFor = (offer: Offer, value: unknown) => offer !== "intro" && typeof value === "number" && Number.isInteger(value) && value >= 2 && value <= 5 ? value : OFFERS[offer].count;
const quantityFor = (offer: Offer, count: number) => offer === "followup" ? count : 1;
const amountFor = (offer: Offer, count: number) => OFFERS[offer].amount * quantityFor(offer, count)
    + (offer === "full" ? OFFERS.followup.amount * (count - 1) : 0);
const labelFor = (offer: Offer, count: number) => offer === "full" && count > 1 ? OFFERS.full.title + " plus " + (count - 1) + " extra" + (count > 2 ? "s" : "") : OFFERS[offer].title;
const pickOffer = (value: unknown): Offer | null => typeof value === "string" && Object.hasOwn(OFFERS, value) ? value as Offer : null;
const ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const SUB = /^sub_[a-zA-Z0-9_]+$/;
const INVOICE = /^in_[a-zA-Z0-9_]+$/;
const SID = /^cs_(?:test|live)_[a-zA-Z0-9]+$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LOCATION = "Snap Fitness Tweed South, Tweed City Shopping Centre, Shop 311, 54 Minjungbal Drive, Tweed Heads South NSW";
const json = (body: Row, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
const clean = (s: unknown, max: number) => typeof s === "string" ? s.trim().slice(0, max) : "";
const nowIso = () => new Date().toISOString();
const endBuffer = (slot: Slot) => new Date(Date.parse(slot.end) + 15 * 60000).toISOString();
const dateLabel = (when: string) => new Intl.DateTimeFormat("en-AU", { dateStyle: "full", timeStyle: "short", timeZone: "Australia/Sydney" }).format(new Date(when));

export function createTweedCheckout(deps: {
    freeBeforeInvite: (start:string, end:string, eventId:string) => Promise<boolean>;
    env: (name: string) => string;
    origin: () => string;
    store: Store;
    slots: (offer: Offer, legacyMain?: boolean) => Promise<{ calendarConnected: boolean; slots: Slot[] }>;
    calendar: () => Promise<{ token: string; id: string }>;
}) {
    const { env, origin, store } = deps;
    const billingMarker = "balance_tweed_weekly_v1";
    const weeklyPrice = (type: "full" | "followup") => env(type === "full" ? "TWEED_PT_WEEKLY_PRICE_ID" : "TWEED_PT_WEEKLY_EXTRA_PRICE_ID");
    const rpc = (name: string, body: Row = {}) => store("rpc/" + name, { method: "POST", body: JSON.stringify(body) });
    const priceId = (offer: Offer) => env(OFFERS[offer].key);
    async function enabled(offer: Offer = "intro") {
        if (!/^price_[a-zA-Z0-9]+$/.test(priceId(offer)) || !env("STRIPE_SECRET_KEY") || !env("STRIPE_WEBHOOK_SECRET")
            || !env("RESEND_API_KEY") || !env("BOOKING_EMAIL_FROM") || !EMAIL.test(env("BOOKING_NOTIFY_EMAIL"))) return false;
        try {
            return await store("rpc/tweed_booking_reservation_guard_ready", { method: "POST", body: "{}" }) === true;
        } catch { return false; }
    }
    async function weeklyEnabled() {
        if (env("TWEED_PT_WEEKLY_ENABLED") !== "true" || !env("TWEED_WEEKLY_LINK_SECRET") || !["full","followup"].every(type => /^price_[a-zA-Z0-9]+$/.test(weeklyPrice(type as "full" | "followup")))) return false;
        try {
            await store("tweed_weekly_members?select=id&limit=0");
            return await enabled("full") && await enabled("followup");
        } catch { return false; }
    }

    const stripe = () => new StripeCheckoutClient(env("STRIPE_SECRET_KEY"), { apiVersion: "2026-11-18.endive" });
    const query = (key: string, id: string) => "balance_bookings?status=eq.confirmed&metadata->>source=eq." + SOURCE + "&metadata->>" + key + "=eq." + id;
    const rows = async (key: string, id: string) => await store(query(key, id) + "&order=starts_at.asc&limit=5") as Row[];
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
        const weekly = input.frequency === "weekly";
        if (weekly && input.termsVersion !== WEEKLY_TERMS) return json({ error: "review_terms" }, 409);
        if ((weekly && (offer !== "full" || !(await weeklyEnabled()))) || (!weekly && input.frequency != null && input.frequency !== "once")) return json({ error: "weekly_request_only" }, 409);
        if (!(await enabled(offer))) return json({ error: "booking_not_open" }, 409);
        const spec = OFFERS[offer];
        const name = clean(input.name, 120);
        const email = clean(input.email, 320).toLowerCase();
        const selected: string[] = Array.isArray(input.starts) ? input.starts : [];
        const count = countFor(offer, selected.length);
        if (!name || !EMAIL.test(email) || selected.length !== count || new Set(selected).size !== count || !selected.every(s => typeof s === "string" && s.length === 24)) return json({ error: "check_details" }, 400);
        const weeklyCount = weekly ? input.weeklyCount : count;
        if (weekly && (!Number.isInteger(weeklyCount) || weeklyCount < 1 || weeklyCount > 5 || count > weeklyCount)) return json({ error: "check_details" }, 400);
        const mixed = offer === "full" && count > 1;
        if (mixed && !(await enabled("followup"))) return json({ error: "booking_not_open" }, 409);
        const [availability, additional] = await Promise.all([deps.slots(offer), mixed ? deps.slots("followup") : Promise.resolve(null)]);
        if (!availability.calendarConnected || (mixed && !additional?.calendarConnected)) return json({ error: "calendar_unavailable" }, 503);
        const requested = [...selected].sort();
        const slots = requested.map((start, i) => (mixed && i > 0 ? additional! : availability).slots
            .find(s => s.start === start && Date.parse(s.start) > Date.now() + 45 * 60000));
        if (slots.some(s => !s)) return json({ error: "slot_taken" }, 409);
        const available = slots as Slot[];
        const dateOnly = new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Sydney" });
        if (offer === "intro" && new Set(available.map(slot => dateOnly.format(new Date(slot.start)))).size !== count) return json({ error: "separate_dates_required" }, 400);
        if (available.some((slot, index) => index > 0 && slot.start < endBuffer(available[index - 1]))) return json({ error: "slot_taken" }, 409);
        const client = stripe();
        const items = [{ price: priceId(offer), quantity: quantityFor(offer, count), amount: spec.amount, recurring: false }];
        const extraCount = (weekly ? weeklyCount : count) - 1;
        if (offer === "full" && extraCount > 0) items.push({ price: priceId("followup"), quantity: extraCount, amount: OFFERS.followup.amount, recurring: false });
        if (weekly) {
            items.push({ price: weeklyPrice("full"), quantity: 1, amount: OFFERS.full.amount, recurring: true });
            if (extraCount) items.push({ price: weeklyPrice("followup"), quantity: extraCount, amount: OFFERS.followup.amount, recurring: true });
        }
        const prices = await Promise.all(items.map(item => client.prices.retrieve(item.price)));
        if (prices.some((price, i) => !price.active || price.type !== (items[i].recurring ? "recurring" : "one_time") || price.currency !== "aud"
            || price.unit_amount !== items[i].amount || price.tax_behavior !== "inclusive"
            || (items[i].recurring && (price.recurring?.interval !== "week" || price.recurring?.interval_count !== 1)))) return json({ error: "booking_not_open" }, 503);
        const referral = pickReferral(input.ref);
        const batch = randomUUID();
        const expires = Math.floor(Date.now() / 1000) + 32 * 60;
        const meta = { source: SOURCE, tweed_batch: batch, tweed_state: "held", tweed_expires: expires, tweed_price: priceId(offer), tweed_offer: offer, tweed_count: count,
            ...(offer === "full" ? { pt_terms: "pt45_check20", pt_main_start: requested[0] } : {}),
            ...(referral ? { tweed_referral: referral } : {}),
            ...(weekly ? { tweed_frequency: "weekly", tweed_weekly_count: weeklyCount, paid_agreement: WEEKLY_TERMS } : {}) };
        try {
            // A single DB statement reserves every start or none. Stored windows include the buffer.
            const held = await store("balance_bookings", { method: "POST", body: JSON.stringify(available.map((slot, index) => ({
                name, email, starts_at: slot.start, ends_at: endBuffer(slot), timezone: "Australia/Sydney",
                status: "confirmed", metadata: weekly && index === 0 ? { ...meta, tweed_weekly_signup: true } : meta, call_type: "phone",
            }))) }) as Row[];
            if (held.length !== count) throw Error("Tweed reservation was not created");
        } catch (error) {
            if ((error as Row).status === 409) return json({ error: "slot_taken" }, 409);
            throw error;
        }
        // No customer receives a payable URL until all rows are bound to this exact checkout ID.
        // The reconciler releases unbound rows only after the payment session itself must have expired.
        const weeklyTotal = amountFor("full", weeklyCount);
        const lineItems: Row[] = items.map(({ price, quantity, amount, recurring }) => {
            // Legacy Stripe product copy promises 60 + 15. Do not edit historical products.
            if (offer !== "full" || amount !== OFFERS.full.amount) return { price, quantity };
            return { quantity, price_data: { currency: "aud", unit_amount: amount, tax_behavior: "inclusive",
                product_data: { name: "Tweed South PT · 45 minutes + separate 20-minute check-in" },
                ...(recurring ? { recurring: { interval: "week" } } : {}) } };
        });
        if (weekly) lineItems.push({ quantity: 1, price_data: { currency: "aud", unit_amount: ONBOARDING,
            tax_behavior: "inclusive", product_data: { name: "Balance coaching onboarding (once)" } } });
        const checkout = await client.checkout.sessions.create({
            mode: weekly ? "subscription" : "payment",
            line_items: lineItems,
            ...(weekly ? {
                subscription_data: {
                    trial_end: renewalTimestamp(available[0].start),
                    metadata: { purpose: billingMarker, tweed_batch: batch, tweed_weekly_count: weeklyCount,
                        paid_agreement: WEEKLY_TERMS, commitment_weeks: "12", onboarding_minor: "9900",
                        commitment_start: String(renewalTimestamp(available[0].start) - 604800), cancellation_notice_days: "30" }
                },
                custom_text: { submit: { message: `A$${(weeklyTotal+ONBOARDING)/100} today includes week one and A$99 onboarding. A$${weeklyTotal/100}/week from one week after the first visit. Minimum 12 weekly payments (A$${(12*weeklyTotal+ONBOARDING)/100} total). Then weekly until cancelled. One month’s notice by email.` } },
                payment_method_collection: "always"
            } : {}),
            customer_email: email, phone_number_collection: { enabled: true },
            expires_at: expires, client_reference_id: batch,
            integration_identifier: "balance_tweed_vpdxqkcm",
            excluded_payment_method_types: ["au_becs_debit"],
            automatic_tax: { enabled: true },
            adaptive_pricing: { enabled: false }, metadata: { purpose: MARKER, tweed_batch: batch },
            success_url: origin() + "/tweed-south#receipt=" + batch,
            cancel_url: origin() + "/tweed-south?booking=" + (weekly ? "recurring" : offer === "intro" ? "intro" : "sessions")
                + (referral ? "&ref=" + encodeURIComponent(referral) : "") + "#cancelled",
        }, { idempotencyKey: "tweed-" + batch });
        if (!SID.test(checkout.id) || new URL(checkout.url).origin !== "https://checkout.stripe.com") throw Error("Invalid checkout destination");
        const persisted = weekly ? await rpc("tweed_weekly_bind_checkout", { p_batch: batch, p_session: checkout.id }) as Row[] : await patch(query("tweed_batch", batch) + "&metadata->>tweed_state=eq.held", {
            metadata: { ...meta, tweed_checkout: checkout.id },
        });
        if (persisted.length !== count) throw Error("Tweed checkout could not be bound");
        return json({ checkoutUrl: checkout.url }, 201);
    }

    async function writeCalendarEvent(row: Row, replacementId?:string) {
        if (!replacementId && row.calendar_event_id) return;
        const { token, id } = await deps.calendar();
        if (!token) throw Error("Calendar is disconnected");
        const eventId = replacementId || "ba1a" + String(row.id).replaceAll("-", "");
        if (row.metadata?.tweed_batch && !await deps.freeBeforeInvite(row.starts_at,row.ends_at,eventId)) throw Error("PT calendar conflict or unavailable");
        const endpoint = "https://www.googleapis.com/calendar/v3/calendars/"  + encodeURIComponent(id) + "/events";
        const headers = { Authorization: "Bearer " + token, "Content-Type": "application/json" };
        const plan = pickOffer(row.metadata?.tweed_offer) || "intro";
        const sessionMinutes = Math.round((Date.parse(row.ends_at) - Date.parse(row.starts_at)) / 60000) - 15;
        // Equal-length visits need an explicit main slot. Legacy batches used duration.
        const current = row.metadata?.pt_terms === "pt45_check20";
        const extra = current ? row.metadata.pt_main_start && Date.parse(row.metadata.pt_main_start) !== Date.parse(row.starts_at) : sessionMinutes === 45;
        const spec = OFFERS[plan === "full" && extra ? "followup" : plan];
        const sessionEnd = new Date(Date.parse(row.ends_at) - 15 * 60000).toISOString();
        // Keep the private transition buffer outside the customer’s training invitation.
        for (const [buffer, id] of [[true, eventId + "b"], [false, eventId]] as const) {
            const response = await fetch(endpoint + "?sendUpdates=" + (buffer ? "none" : "all"), {
                method: "POST", headers,
                body: JSON.stringify({
                    id, summary: buffer ? "PT buffer" : "Tweed South PT with " + clean(row.name, 120), location: LOCATION,
                    description: buffer ? "" : row.metadata?.pt_terms==="first65"
                        ? (sessionMinutes===65?"65 minutes · 20-minute accountability check-in followed by 45 minutes of PT.":"Extra PT · 45 minutes.")+" Meet Shannon at the gym reception."
                        : spec === OFFERS.full && current
                        ? `Tweed South coaching: 45 minutes of personal training. Meet Shannon at the gym reception.\nBook your separate 20-minute accountability check-in: ${origin()}/book?source=pt_accountability`
                        : spec.title + " (" + sessionMinutes + " minutes).\nMeet Shannon at the gym reception."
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
        if (!replacementId) await patch("balance_bookings?id=eq." + row.id, { calendar_event_id: eventId });
    }

    function paymentMatches(session: Row, batch: string, checkoutId: string, amount: number, weekly: boolean) {
        return session.id === checkoutId && session.metadata?.purpose === MARKER && session.metadata?.tweed_batch === batch
            && session.client_reference_id === batch && session.mode === (weekly ? "subscription" : "payment") && session.amount_total === amount && session.currency === "aud";
    }

    async function sendOwnerNotice(bookings: Row[], batch: string, offer: Offer) {
        const first = bookings[0];
        const meta = first.metadata;
        if (meta.tweed_owner_notice || Date.parse(meta.tweed_paid_at) + 20 * 3600000 < Date.now()) return;
        const referral = pickReferral(meta.tweed_referral);
        const referralLabel = referral && bookings.every(row => row.metadata.tweed_referral === referral)
            ? REFERRALS[referral] : null;
        const to = env("BOOKING_NOTIFY_EMAIL"), from = env("BOOKING_EMAIL_FROM"), key = env("RESEND_API_KEY");
        if (!EMAIL.test(to) || !from || !key) throw Error("Tweed booking alert is not configured");
        const result = await fetch("https://api.resend.com/emails", {
            method: "POST", headers: { Authorization: "Bearer " + key, "Content-Type": "application/json", "Idempotency-Key": "tweed-owner-" + batch },
            body: JSON.stringify({
                to: [to], from, subject: "Confirmed booking: " + labelFor(offer, bookings.length),
                text: labelFor(offer, bookings.length) + " for " + clean(first.name, 120)
                    + (meta.tweed_contact_phone ? "\nPhone: " + meta.tweed_contact_phone : "")
                    + (referralLabel ? "\nBooking link: " + referralLabel : "")
                    + (offer !== "full" ? "" : meta.pt_terms === "pt45_check20"
                        ? "\nPT: 45 minutes of training. Confirm the separate 20-minute accountability check-in with this client."
                        : "\nArrange the 15-minute accountability check-in with this client.")
                    + "\n\n" + bookings.map(b => dateLabel(b.starts_at)).join("\n")
                    + "\nNSW local time. The sessions are in your Google Calendar.\n\n" + LOCATION,
            }),
        });
        if (!result.ok) throw Error("Tweed booking alert pending");
        if (meta.tweed_frequency === "weekly") {
            await rpc("tweed_weekly_patch_signup", { p_batch: batch, p_patch: { tweed_owner_notice: nowIso() } });
        } else {
            await patch(query("tweed_batch", batch) + "&metadata->>tweed_state=eq.paid", { metadata: { ...meta, tweed_owner_notice: nowIso() } });
        }
    }

    async function reconcile(batch: string, suppliedSession?: string) {
        const bookings = await rows("tweed_batch", batch);
        const meta = bookings[0]?.metadata;
        const offer = pickOffer(meta?.tweed_offer ?? "intro");
        if (!meta || !offer || bookings.length !== countFor(offer, meta.tweed_count)) return { status: "unavailable" };
        if (bookings.some(b => b.metadata.tweed_checkout !== meta.tweed_checkout || b.metadata.tweed_state !== meta.tweed_state)) throw Error("Mismatched Tweed rows");
        const path = query("tweed_batch", batch) + "&metadata->>tweed_state=eq.held";
        const weekly = meta.tweed_frequency === "weekly";
        if (!meta.tweed_checkout && meta.tweed_state !== "paid") {
            if (Number(meta.tweed_expires) * 1000 + 10 * 60000 < Date.now()) await patch(path + "&metadata->>tweed_checkout=is.null", { status: "cancelled" });
            return { status: "pending" };
        }
        if (suppliedSession && suppliedSession !== meta.tweed_checkout) return { status: "unavailable" };
        if (meta.tweed_state === "held") {
            const session = await stripe().checkout.sessions.retrieve(meta.tweed_checkout);
            const initialAmount = amountFor(offer, weekly ? meta.tweed_weekly_count : bookings.length)
                + (weekly && meta.paid_agreement === WEEKLY_TERMS ? ONBOARDING : 0);
            if (!paymentMatches(session, batch, meta.tweed_checkout, initialAmount, weekly)) throw Error("Invalid Tweed payment");
            if (session.status === "expired" && session.payment_status === "unpaid") {
                await patch(path, { status: "cancelled" });
                return { status: "expired" };
            }
            if (session.status !== "complete" || session.payment_status !== "paid") return { status: "pending" };
            let membership = {};
            if (weekly) {
                if (!SUB.test(session.subscription) || !/^cus_[a-zA-Z0-9]+$/.test(session.customer)) throw Error("Weekly checkout missing membership identifiers");
                const subscription = await stripe().subscriptions.retrieve(session.subscription);
                const invoiceId = session.invoice || subscription.latest_invoice;
                if (!INVOICE.test(invoiceId) || subscription.metadata?.purpose !== billingMarker || subscription.metadata?.tweed_batch !== batch) throw Error("Weekly membership mismatch");
                const invoice = await stripe().invoices.retrieve(invoiceId);
                if (invoice.status !== "paid" || invoice.amount_paid !== initialAmount || invoice.currency !== "aud" || invoice.customer !== session.customer) throw Error("Weekly initial invoice is not paid");
                membership = { tweed_subscription: session.subscription, tweed_customer: session.customer, tweed_invoice: invoiceId };
            }
            // Keep PT contact details out of the phone-call reminder queue.
            const contactPhone = normalizeSmsPhone(session.customer_details?.phone);
            const proof = {
                ...membership, tweed_state: "paid", tweed_paid_at: nowIso(),
                ...(contactPhone ? { tweed_contact_phone: contactPhone } : {}),
            };
            const paid = weekly ? await rpc("tweed_weekly_patch_signup", { p_batch: batch, p_patch: proof, p_held_only: true }) as Row[] : await patch(path, { metadata: { ...meta, ...proof } });
            if (paid.length !== bookings.length) return { status: "pending" };
            for (const row of bookings) row.metadata = paid.find(updated => updated.id === row.id)?.metadata || { ...row.metadata, ...proof };
        } else if (meta.tweed_state !== "paid") {
            return { status: "unavailable" };
        }
        if (weekly) {
            const payment = bookings[0].metadata;
            if (!(await rpc("tweed_weekly_activate", {
                p_member: batch, p_subscription: payment.tweed_subscription, p_customer: payment.tweed_customer,
                p_invoice: payment.tweed_invoice, p_sessions: payment.tweed_weekly_count
            }))) throw Error("Weekly membership not activated");
            if (!payment.tweed_link_sent_at) {
                await sendMemberLink(bookings[0], batch);
                payment.tweed_link_sent_at = nowIso();
                await rpc("tweed_weekly_patch_signup", { p_batch: batch, p_patch: { tweed_link_sent_at: payment.tweed_link_sent_at } });
            }
        }
        await Promise.all(bookings.map(row=>writeCalendarEvent(row)));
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

    const localDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Australia/Sydney" });
    const dayNumber = (date: string) => Date.parse(date + "T00:00:00Z") / 86400000;

    function renewalTimestamp(firstStart: string) {
        const target = Date.parse(localDate.format(new Date(firstStart)) + "T00:00:00Z") + 7 * 86400000;
        const wallTime = new Intl.DateTimeFormat("en-GB", {
            timeZone: "Australia/Sydney", timeZoneName: "longOffset"
        });
        const day = new Date(target);
        const offset = wallTime.formatToParts(new Date(target - 12 * 3600000)).find(part => part.type === "timeZoneName")?.value.replace("GMT", "");
        if (!offset || !/^\+\d\d:\d\d$/.test(offset)) throw Error("Sydney timezone unavailable");
        return Date.parse(day.toISOString().slice(0,10) + "T00:00:00" + offset) / 1000;
    }

    const signatureFor = (id: string) => createHmac("sha256", env("TWEED_WEEKLY_LINK_SECRET")).update("tweed-weekly:" + id).digest("hex");
    const memberURL = (id: string) => origin() + "/book-now#weekly=" + id + "." + signatureFor(id);

    async function sendMemberLink(first: Row, memberId: string) {
        const response = await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: { Authorization: "Bearer " + env("RESEND_API_KEY"), "Content-Type": "application/json", "Idempotency-Key": "tweed-weekly-" + memberId },
            body: JSON.stringify({
                to: [first.email], from: env("BOOKING_EMAIL_FROM"), subject: "Your weekly Tweed South PT booking link",
                text: "Use this private link to book upcoming sessions and see your available credits. Save the link for future bookings.\n\n" + memberURL(memberId)
            })
        });
        if (!response.ok) throw Error("Weekly booking link email pending");
    }

    const billingMember = async (id: string, field = "id") =>
        (await store("tweed_weekly_members?" + field + "=eq." + encodeURIComponent(id) + "&limit=1") as Row[])[0];

    async function memberBooking(req: Request) {
        const [id, signature, unexpected] = (req.headers.get("authorization") || "").replace(/^Bearer /, "").split(".");
        if (!env("TWEED_WEEKLY_LINK_SECRET") || !ID.test(id) || !/^[a-f0-9]{64}$/.test(signature) || unexpected
            || !timingSafeEqual(Buffer.from(signature), Buffer.from(signatureFor(id)))) return json({ error: "invalid_booking_link" }, 401);
        const member = await billingMember(id);
        if (!member) return json({ error: "invalid_booking_link" }, 404);
        if (member.status === "review") return json({ error: "contact_shannon" }, 409);

        const currentTerms = (await store("balance_bookings?select=id&metadata->>tweed_batch=eq." + id
            + "&metadata->>tweed_weekly_signup=eq.true&metadata->>pt_terms=eq.pt45_check20&limit=1") as Row[]).length > 0;
        if (req.method === "GET") {
            const credits = await store("tweed_weekly_credits?member_id=eq." + id + "&revoked=eq.false&select=week_no,seat") as Row[];
            const reservations = await store("tweed_weekly_reservations?member_id=eq." + id + "&select=week_no,seat,balance_bookings(starts_at,status,calendar_event_id)&order=week_no.desc") as Row[];
            const booked = new Set(reservations.map(row => row.week_no + "/" + row.seat));
            const unused = credits.filter(row => !booked.has(row.week_no + "/" + row.seat));
            return json({
                mainMinutes: currentTerms ? 45 : 60, checkinMinutes: currentTerms ? 20 : 15,
                mainCredits: unused.filter(row => row.seat === 1).length,
                extraCredits: unused.filter(row => row.seat > 1).length,
                firstDate: member.first_visit_date, weeklyCount: member.sessions_per_week,
                bookAhead: member.status === "active", bookings: reservations
                    .filter(row => row.balance_bookings?.status === "confirmed" && Date.parse(row.balance_bookings.starts_at) > Date.now())
                    .map(row => ({ when: row.balance_bookings.starts_at, confirmed: Boolean(row.balance_bookings.calendar_event_id) }))
            });
        }

        if (req.method !== "POST" || req.headers.get("origin") !== origin() || !req.headers.get("content-type")?.startsWith("application/json")) return json({ error: "invalid_request" }, 400);
        const raw = await req.text();
        if (raw.length > 1500) return json({ error: "invalid_request" }, 400);
        let input: Row;
        try { input = JSON.parse(raw); } catch { return json({ error: "invalid_request" }, 400); }
        const visits = input?.visits;
        if (!Array.isArray(visits) || visits.length < 1 || visits.length > 5 || visits.some(v => !v || !["full","followup"].includes(v.kind) || typeof v.start !== "string" || v.start.length !== 24)
            || new Set(visits.map(v => v.start)).size !== visits.length) return json({ error: "invalid_request" }, 400);
        const offers = [...new Set<Offer>(visits.map(v => v.kind))];
        const current = await Promise.all(offers.map(kind => deps.slots(kind, kind === "full" && !currentTerms)));
        if (current.some(data => !data.calendarConnected)) return json({ error: "calendar_unavailable" }, 503);
        const matches = visits.map(visit => {
            const slot = current[offers.indexOf(visit.kind)].slots.find(slot => slot.start === visit.start);
            return slot && { start_at: slot.start, end_at: endBuffer(slot), kind: visit.kind };
        });
        if (matches.some(slot => !slot)) return json({ error: "slot_taken" }, 409);
        let result: Row[];
        try {
            result = await rpc("tweed_weekly_book", { p_member: id, p_slots: matches }) as Row[];
        } catch (problem) {
            const error = problem as Row;
            if (error.status === 409) return json({ error: "slot_taken" }, 409);
            if (error.status === 404 || String(error.message).includes("No matching session credit")) return json({ error: "no_session_credit" }, 409);
            throw problem;
        }
        // Once the transaction commits the booking must not be re-submitted on a calendar hiccup.
        // Unsent invitations are picked up by the existing reconciliation worker.
        await Promise.allSettled(result.filter(row => row.funded).map(async row => {
            const booking = (await rows("tweed_batch", row.booking_id))[0];
            if (booking) await writeCalendarEvent(booking);
        }));
        return json({ visits: result.map(row => ({ when: row.starts_at, paid: row.funded })) }, 201);
    }

    async function billingEvent(event: Row) {
        const data = event.data?.object;
        if (!data?.id) return;
        if (event.type.startsWith("customer.subscription.")) {
            if (!SUB.test(data.id) || data.metadata?.purpose !== billingMarker) return;
            const member = await billingMember(data.id, "stripe_subscription_id");
            if (!member || member.status === "review") return;
            const current = await stripe().subscriptions.retrieve(data.id);
            const status = ["active","trialing"].includes(current.status) ? "active" : ["canceled","incomplete_expired"].includes(current.status) ? "ended" : "paused";
            const end = current.cancel_at || (current.cancel_at_period_end ? current.items?.data?.[0]?.current_period_end : null);
            await store("tweed_weekly_members?id=eq." + member.id + "&status=neq.review", {
                method: "PATCH", body: JSON.stringify({ status, cancel_after: end ? new Date(end * 1000).toISOString() : null })
            });
            if (status === "ended") await rpc("tweed_weekly_patch_signup", { p_batch: member.id, p_patch: { tweed_weekly_signup: false } });
            await rpc("tweed_weekly_reconcile_reservations");
            return;
        }
        if (event.type === "invoice.paid" || event.type === "invoice.payment_failed") {
            const parent = data.parent?.subscription_details;
            if (parent?.metadata?.purpose !== billingMarker || !SUB.test(parent.subscription) || !INVOICE.test(data.id)) return;
            if (data.billing_reason !== "subscription_cycle") return;
            const member = await billingMember(parent.subscription, "stripe_subscription_id");
            if (!member) throw Error("Weekly initial checkout pending reconciliation");
            if (event.type === "invoice.payment_failed") return sendBillingNotice(event, member);
            const invoice = await stripe().invoices.retrieve(data.id);
            const item = invoice.lines?.data?.find((line: Row) => parent.metadata.paid_agreement === WEEKLY_TERMS
                ? line.amount === OFFERS.full.amount && line.quantity === 1 && line.parent?.type === "subscription_item_details"
                : (line.pricing?.price_details?.price || line.price?.id) === weeklyPrice("full"));
            if (!item?.period?.start || invoice.status !== "paid" || invoice.currency !== "aud"
                || invoice.amount_paid !== amountFor("full", member.sessions_per_week)
                || invoice.parent?.subscription_details?.subscription !== member.stripe_subscription_id
                || invoice.customer !== member.stripe_customer_id) throw Error("Weekly invoice does not match agreed plan");
            const date = localDate.format(new Date(item.period.start * 1000));
            // Stripe anchors to the same UTC instant through Sydney daylight-saving changes.
            const week = Math.round((dayNumber(date) - dayNumber(member.first_visit_date)) / 7);
            if (!(await rpc("tweed_weekly_pay_cycle", { p_member: member.id, p_week: week, p_invoice: data.id }))) throw Error("Renewal held for review");
            await rpc("tweed_weekly_reconcile_reservations");
            return;
        }
        if (!["charge.refunded","charge.dispute.created","radar.early_fraud_warning.created"].includes(event.type)) return;
        let paymentIntent = data.payment_intent;
        if (!paymentIntent && /^ch_[a-zA-Z0-9]+$/.test(data.charge)) paymentIntent = (await stripe().charges.retrieve(data.charge)).payment_intent;
        const directInvoice = data.invoice;
        const invoices = INVOICE.test(directInvoice) ? [directInvoice] : /^pi_[a-zA-Z0-9]+$/.test(paymentIntent)
            ? (await stripe().invoicePayments.list(paymentIntent)).data.map((row: Row) => row.invoice).filter((id: string) => INVOICE.test(id)) : [];
        if (!invoices.length) return;
        const credit = (await store("tweed_weekly_credits?stripe_invoice_id=in.(" + invoices.join(",") + ")&limit=1") as Row[])[0];
        if (!credit) return;
        const member = await billingMember(credit.member_id);
        if (!member) return;
        await store("tweed_weekly_members?id=eq." + member.id, { method: "PATCH", body: '{"status":"review"}' });
        await store("tweed_weekly_credits?stripe_invoice_id=eq." + credit.stripe_invoice_id, { method: "PATCH", body: '{"revoked":true}' });
        await sendBillingNotice(event, member);
    }

    async function sendBillingNotice(event: Row, member: Row) {
        if (Number(event.created) * 1000 + 20 * 3600000 < Date.now()) return;
        const response = await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: { Authorization: "Bearer " + env("RESEND_API_KEY"), "Content-Type": "application/json", "Idempotency-Key": "tweed-billing-" + event.id },
            body: JSON.stringify({
                to: [env("BOOKING_NOTIFY_EMAIL")], from: env("BOOKING_EMAIL_FROM"), subject: "Review weekly Tweed PT billing",
                text: event.type + " for " + clean(member.name, 120) + " (" + member.stripe_subscription_id + "). Review the invoice and any upcoming training in Stripe and Calendar."
            })
        });
        if (!response.ok) throw Error("Weekly billing notification pending");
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
        if (event.type.startsWith("invoice.") || event.type.startsWith("customer.subscription.") || event.type.startsWith("charge.") || event.type.startsWith("radar.")) {
            await billingEvent(event);
            return json({ ok: true });
        }
        const batch = session.metadata?.tweed_batch;
        if (!["checkout.session.completed", "checkout.session.async_payment_succeeded", "checkout.session.async_payment_failed", "checkout.session.expired"].includes(event.type)
            || session.metadata?.purpose !== MARKER || !ID.test(batch) || !SID.test(session.id)) return json({ ok: true });
        await reconcile(batch, session.id);
        return json({ ok: true });
    }

    async function recover() {
        if (!env("STRIPE_SECRET_KEY")) return;
        if (env("TWEED_WEEKLY_LINK_SECRET")) {
            try { await rpc("tweed_weekly_reconcile_reservations"); } catch { console.warn("[tweed] weekly reservation reconciliation incomplete"); }
        }
        const records = await store("balance_bookings?select=metadata&status=eq.confirmed&metadata->>source=eq." + SOURCE
            + "&or=(metadata->>tweed_state.eq.held,and(metadata->>tweed_state.eq.paid,or(calendar_event_id.is.null,metadata->>tweed_owner_notice.is.null)))&starts_at=gt." + encodeURIComponent(nowIso()) + "&limit=50") as Row[];
        const ids = [...new Set(records.map(r => r.metadata?.tweed_batch))].filter(id => ID.test(id));
        for (let i = 0; i < ids.length; i += 4) {
            const outcomes = await Promise.allSettled(ids.slice(i, i + 4).map(batch => reconcile(batch)));
            if (outcomes.some(v => v.status === "rejected")) console.warn("[tweed] checkout reconciliation incomplete");
        }
    }
    return { writeCalendarEvent, enabled, weeklyEnabled, start, status, webhook, recover, memberBooking };
}
