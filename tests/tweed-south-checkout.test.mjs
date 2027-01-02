import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createTweedCheckout } from "../netlify/functions/_lib/tweed-checkout.mts";

const host = "https://balance.example";
const starts = ["2031-01-05T19:00:00.000Z", "2031-01-07T19:00:00.000Z"];
const slots = starts.map(start => ({ start, end: start.replace("19:00", "19:45") }));
const secret = "test_local_webhook";
const checkoutId = "cs_test_mock123";
const goodSelection = { name: "Test Person", email: "test@example.invalid", starts };
const request = (body = goodSelection, origin = host) => new Request(host + "/api/booking/tweed-checkout", { headers: { origin, "Content-Type": "application/json" }, method: "POST", body: JSON.stringify(body) });

async function fixture(t, opts = {}) {
    const table = [];
    const rpcCalls = [];
    const offered = opts.offered || slots;
    let session;
    let cancelUrl;
    let checked = 0;
    const events = new Map();
    const notices = new Map();
    const env = { TWEED_PT_STRIPE_PRICE_ID: "price_Intro", STRIPE_SECRET_KEY: "test_local_secret", STRIPE_WEBHOOK_SECRET: secret, RESEND_API_KEY: "mock_resend", BOOKING_EMAIL_FROM: "sender@example.invalid", BOOKING_NOTIFY_EMAIL: "owner@example.invalid", TWEED_PT_FULL_PRICE_ID: "price_Full", TWEED_PT_FOLLOWUP_PRICE_ID: "price_Follow" };
    if (opts.weekly) Object.assign(env, {
        TWEED_PT_WEEKLY_ENABLED: "true", TWEED_WEEKLY_LINK_SECRET: "local-signing-secret",
        TWEED_PT_WEEKLY_PRICE_ID: "price_WeeklyMain", TWEED_PT_WEEKLY_EXTRA_PRICE_ID: "price_WeeklyExtra"
    });
    if (opts.disabled) delete env.TWEED_PT_STRIPE_PRICE_ID;
    const originalFetch = global.fetch;
    t.after(() => { global.fetch = originalFetch; });
    global.fetch = async (url, init = {}) => {
        const target = new URL(url);
        if (target.hostname === "api.stripe.com") {
            if (target.pathname.includes("price_Weekly")) return Response.json({
                active: true, type: "recurring", currency: "aud", tax_behavior: "inclusive",
                unit_amount: target.pathname.endsWith("Main") ? 12500 : 9000, recurring: { interval: "week", interval_count: 1 }
            });
            if (target.pathname === "/v1/subscriptions/sub_fixture") return Response.json({
                id: "sub_fixture", latest_invoice: "in_first", metadata: { purpose: "balance_tweed_weekly_v1", tweed_batch: session.client_reference_id }
            });
            if (target.pathname === "/v1/invoices/in_first") return Response.json({
                id: "in_first", status: "paid", currency: "aud", amount_paid: 58400, customer: "cus_fixture"
            });
            if (target.pathname.startsWith("/v1/prices/")) return Response.json({ active: true, type: "one_time", currency: "aud", tax_behavior:"inclusive", unit_amount: opts.amount || (target.pathname.endsWith("Full") ? 12500 : target.pathname.endsWith("Follow") ? 9000 : 7500) });
            if (target.pathname === "/v1/checkout/sessions" && init.method === "POST") {
                checked++;
                if (opts.price === "price_Full") assert.equal(init.body.get("line_items[0][price_data][unit_amount]"), "12500");
                else assert.equal(init.body.get("line_items[0][price]"), opts.price || "price_Intro");
                assert.equal(init.body.get("line_items[0][quantity]"), String(opts.quantity || 1));
                if (opts.mixed || opts.weekly) assert.equal(init.body.get("line_items[1][price]"), "price_Follow");
                else assert.equal(init.body.get("line_items[1][price]"), null);
                assert.equal(init.body.get("mode"), opts.weekly ? "subscription" : "payment");
                if (opts.weekly) {
                    assert.equal(init.body.get("line_items[1][quantity]"), "4");
                    assert.equal(init.body.get("line_items[2][price_data][recurring][interval]"), "week");
                    assert.equal(init.body.get("line_items[4][price_data][unit_amount]"), "9900");
                    assert.equal(init.body.get("line_items[4][price_data][recurring][interval]"), null);
                    assert.equal(init.body.get("subscription_data[metadata][commitment_weeks]"), "12");
                    assert.equal(init.body.get("line_items[3][price]"), "price_WeeklyExtra");
                    assert.equal(init.body.get("line_items[3][quantity]"), "4");
                    assert.equal(Number(init.body.get("subscription_data[trial_end]")), Date.parse("2031-01-12T13:00:00.000Z") / 1000);
                }
                assert.equal(init.body.get("automatic_tax[enabled]"), "true");
                assert.equal(init.body.get("phone_number_collection[enabled]"), "true");
                assert.equal(init.body.get("metadata[tweed_referral]"), null);
                cancelUrl = new URL(init.body.get("cancel_url"));
                const batch = init.body.get("metadata[tweed_batch]");
                session = { id: checkoutId, url: "https://checkout.stripe.com/c/pay/mock", client_reference_id: batch, status: "open", mode: opts.weekly ? "subscription" : "payment", payment_status: "unpaid", amount_total: opts.weekly ? 58400 : opts.mixed ? 12500 + ((opts.booked || 2) - 1)*9000 : opts.price === "price_Full" ? 12500 : opts.price === "price_Follow" ? 9000 * (opts.quantity || 1) : 7500, currency: "aud", metadata: { purpose: "balance_tweed_intro_v1", tweed_batch: batch } };
                return Response.json(session);
            }
            if (target.pathname.endsWith(checkoutId)) return Response.json(session);
        }
        if (target.hostname === "api.resend.com") {
            assert.deepEqual(JSON.parse(init.body).to, init.headers["Idempotency-Key"].startsWith("tweed-weekly-") ? ["test@example.invalid"] : ["owner@example.invalid"]);
            notices.set(init.headers["Idempotency-Key"], JSON.parse(init.body));
            return Response.json({ id: "mock_notice" });
        }
        if (target.hostname === "www.googleapis.com") {
            if (init.method === "GET" || !init.method) return new Response(null, { status: 200 });
            const info = JSON.parse(init.body);
            assert.match(info.id, /^[0-9a-v]+$/);
            if (opts.gcalFailure?.value) return new Response(null, { status: 503 });
            if (events.has(info.id)) return new Response(null, { status: 409 });
            events.set(info.id, info);
            return Response.json({ id: info.id });
        }
        throw Error("Unexpected test request: " + target.pathname);
    };
    const checkout = createTweedCheckout({
        env: name => env[name] || "", origin: () => host,
        freeBeforeInvite: async () => !opts.lateConflict,
        calendar: async () => ({ token: "mock" , id: "primary" }),
        slots: async offer => ({ calendarConnected: !opts.calendarOff, slots: offered }),
        store: async (path, init = {}) => {
            const body = init.body ? JSON.parse(init.body) : null;
            if (path.startsWith("tweed_weekly_members?")) return [];
            if (path === "rpc/tweed_weekly_bind_checkout" || path === "rpc/tweed_weekly_patch_signup") {
                const batch = body.p_batch;
                const updated = table.filter(r => r.metadata.tweed_batch === batch && (!body.p_held_only || r.metadata.tweed_state === "held"));
                for (const row of updated) Object.assign(row.metadata, body.p_patch || { tweed_checkout: body.p_session });
                return structuredClone(updated);
            }
            if (path === "rpc/tweed_weekly_activate") { rpcCalls.push(body); return true; }
            if (path === "rpc/tweed_booking_reservation_guard_ready") return !opts.noGuard;
            if (init.method === "POST") {
                assert.equal(body.length, opts.booked || (opts.mixed ? 2 : opts.price ? (opts.quantity || 1) : 2));
                if (table.some(r => r.status === "confirmed" && body.some(b => b.starts_at === r.starts_at))) throw Object.assign(new Error("duplicate"), { status: 409 });
                const inserted = body.map((r, i) => ({ ...r, id: i.toString(16).repeat(32) }));
                table.push(...inserted);
                return structuredClone(inserted);
            }
            let candidates = table;
            const batch = path.match(/tweed_batch=eq\.([^&]+)/)?.[1];
            const id = path.match(/\?id=eq\.([^&]+)/)?.[1];
            if (batch) candidates = candidates.filter(r => r.status === "confirmed" && r.metadata.tweed_batch === batch);
            if (id) candidates = candidates.filter(r => r.id === id);
            if (path.includes("tweed_state=eq.held")) candidates = candidates.filter(r => r.metadata.tweed_state === "held");
            if (init.method === "PATCH") for (const r of candidates) Object.assign(r, structuredClone(body));
            return structuredClone(candidates);
        },
    });
    const webhook = (type, signed = true) => {
        const now = Math.floor(Date.now() / 1000);
        const body = JSON.stringify({ type, data: { object: session } });
        const sig = createHmac("sha256", signed ? secret : "wrong").update(now + "." + body).digest("hex");
        return checkout.webhook(new Request(host + "/api/booking/tweed-webhook", { method: "POST", headers: { "stripe-signature": "t=" + now + ",v1=" + sig }, body }));
    };
    return { checkout, table, events, webhook, notices, rpcCalls, session: () => session, cancelUrl: () => cancelUrl, count: () => checked };
}

test("gates off checkout, rejects unverified calendar, bad price, arbitrary dates and different Origin", async t => {
    for (const [opts, expected, req] of [[{disabled:true},409,request()], [{noGuard:true},409,request()], [{calendarOff:true},503,request()], [{amount:100},503,request()], [{},409,request({...goodSelection,starts:[starts[0],"2031-01-03T20:00:00.000Z"]})], [{},400,request(goodSelection,"https://other.example")]]) {
        await t.test(JSON.stringify(opts) + " status " + expected, async tt => {
            const f = await fixture(tt, opts);
            assert.equal((await f.checkout.start(req)).status, expected);
            assert.equal(f.table.length, 0);
            assert.equal(f.count(), 0);
        });
    }
});

test("two exclusive holds and one checkout; confirmation requires paid signed event and sends only one 45m invite per booking", async t => {
    const f = await fixture(t);
    const results = await Promise.all([f.checkout.start(request()), f.checkout.start(request())]);
    assert.deepEqual(results.map(r => r.status).sort(), [201,409]);
    assert.equal(f.count(), 1);
    assert.equal(f.table.length, 2);
    assert(f.table.every(r => Date.parse(r.ends_at) - Date.parse(r.starts_at) === 60*60000));
    const batch = f.session().client_reference_id;
    assert.equal((await (await f.checkout.status(batch)).json()).status, "pending");
    assert.equal((await f.webhook("checkout.session.completed", false)).status, 400);
    await f.webhook("checkout.session.completed");
    assert.equal(f.events.size, 0);
    Object.assign(f.session(), { status: "complete", payment_status: "paid", customer_details: { phone: "0491 570 006" } });
    await Promise.all([f.webhook("checkout.session.completed"), f.webhook("checkout.session.completed")]);
    assert.equal(f.events.size, 4);
    assert.equal(f.notices.size, 1);
    assert(f.table.every(row => row.metadata.tweed_contact_phone === "+61491570006" && !row.phone));
    assert.match([...f.notices.values()][0].text, /Phone: \+61491570006/);
    assert.equal([...f.events.values()].filter(e => e.attendees).length, 2);
    for (const e of f.events.values()) {
        assert.equal(Date.parse(e.end.dateTime) - Date.parse(e.start.dateTime), (e.attendees ? 45 : 15) * 60000);
    }
    const receipt = await (await f.checkout.status(batch)).json();
    assert.equal(receipt.status, "booked");
    assert.doesNotMatch(JSON.stringify(receipt), /61491570006/);
});

test("the newsletter link stays on both reservations and the single paid owner notice", async t => {
    const f = await fixture(t);
    assert.equal((await f.checkout.start(request({ ...goodSelection, ref: "snap_newsletter" }))).status, 201);
    assert.equal(f.session().amount_total, 7500);
    assert.equal(f.cancelUrl().searchParams.get("ref"), "snap_newsletter");
    assert.equal(f.cancelUrl().hash, "#cancelled");
    assert(f.table.every(r => r.metadata.source === "tweed_south_pt" && r.metadata.tweed_referral === "snap_newsletter" && r.metadata.tweed_state === "held"));
    assert.equal((await (await f.checkout.status(f.session().client_reference_id)).json()).status, "pending");
    assert.equal(f.notices.size, 0);
    assert.equal((await f.checkout.start(request({ ...goodSelection, ref: "fake@example.invalid" }))).status, 409);
    Object.assign(f.session(), { status: "complete", payment_status: "paid" });
    await Promise.all([f.webhook("checkout.session.completed"), f.webhook("checkout.session.completed")]);
    assert(f.table.every(r => r.metadata.tweed_referral === "snap_newsletter" && r.metadata.tweed_state === "paid"));
    assert.equal(new Set(f.table.map(r => r.metadata.tweed_batch)).size, 1);
    assert.equal(f.notices.size, 1);
    assert.match([...f.notices.values()][0].text, /Booking link: Snap Fitness newsletter/);
    const receipt = await (await f.checkout.status(f.session().client_reference_id)).json();
    assert.equal(receipt.status, "booked");
    assert.doesNotMatch(JSON.stringify(receipt), /newsletter/);
});

test("direct, unrecognised and non-string tags never get referral credit", async t => {
    for (const ref of [undefined, "fake@example.invalid", "constructor", ["snap_newsletter"]]) {
        await t.test(JSON.stringify(ref) || "direct", async tt => {
            const f = await fixture(tt);
            assert.equal((await f.checkout.start(request({ ...goodSelection, ref }))).status, 201);
            assert.equal(f.cancelUrl().searchParams.has("ref"), false);
            Object.assign(f.session(), { status: "complete", payment_status: "paid" });
            await f.webhook("checkout.session.completed");
            assert(f.table.every(r => !Object.hasOwn(r.metadata, "tweed_referral")));
            assert.doesNotMatch([...f.notices.values()][0].text, /Booking link:|fake@example/);
        });
    }
});

test("expired Stripe checkout releases the pair without invites", async t => {
    const f = await fixture(t);
    assert.equal((await f.checkout.start(request())).status, 201);
    f.session().status = "expired";
    await f.webhook("checkout.session.expired");
    assert(f.table.every(r => r.status === "cancelled"));
    assert.equal(f.events.size, 0);
});

test("a new Google conflict during checkout blocks the paid intro invitation", async t => {
    const f = await fixture(t, {lateConflict:true});
    await f.checkout.start(request());
    Object.assign(f.session(), {status:"complete",payment_status:"paid"});
    await assert.rejects(f.webhook("checkout.session.completed"),/calendar conflict/);
    assert.equal(f.events.size,0);
    assert(f.table.every(r => r.metadata.tweed_state === "paid"));
});

test("payment survives a temporary Calendar error and retries fulfilment", async t => {
    const gcalFailure = { value: true };
    const f = await fixture(t, { gcalFailure });
    await f.checkout.start(request());
    Object.assign(f.session(), { status: "complete", payment_status: "paid" });
    await assert.rejects(f.webhook("checkout.session.completed"));
    assert(f.table.every(r => r.metadata.tweed_state === "paid"));
    gcalFailure.value = false;
    await f.checkout.recover();
    assert(f.table.every(r => r.calendar_event_id));
});

test("Stripe amount mismatch cannot confirm", async t => {
    const f = await fixture(t);
    await f.checkout.start(request());
    Object.assign(f.session(), { status: "complete", payment_status: "paid", amount_total: 7000 });
    await assert.rejects(f.webhook("checkout.session.completed"));
    assert(f.table.every(r => r.metadata.tweed_state === "held"));
});

test("full session is one A$125 checkout with one invitation and one owner alert", async t => {
    const f = await fixture(t, { price: "price_Full" });
    const result = await f.checkout.start(request({...goodSelection, offer: "full", starts: [starts[0]] }));
    assert.equal(result.status, 201);
    Object.assign(f.session(), { status: "complete", payment_status: "paid" });
    await f.webhook("checkout.session.completed");
    assert.equal(f.events.size, 2);
    assert.equal(f.notices.size, 1);
    assert.equal(f.table.length, 1);
});

test("two follow-ups are a single A$180 one-off checkout, while weekly mode cannot charge", async t => {
    const f = await fixture(t, {price:"price_Follow", quantity:2});
    assert.equal((await f.checkout.start(request({...goodSelection, offer:"followup", frequency:"weekly"}))).status, 409);
    assert.equal(f.count(), 0);
    assert.equal((await f.checkout.start(request({...goodSelection, offer:"followup", frequency:"once"}))).status, 201);
    Object.assign(f.session(), { status:"complete", payment_status:"paid" });
    await f.webhook("checkout.session.completed");
    assert.equal(f.notices.size, 1);
    assert.equal([...f.events.values()].filter(e=>e.attendees).length, 2);
});

test("first 45-minute PT plus one 45-minute follow-up is one A$215 checkout", async t => {
    const f = await fixture(t, {price:"price_Full",mixed:true});
    const result = await f.checkout.start(request({...goodSelection,offer:"full", starts:[...starts].reverse()}));
    assert.equal(result.status, 201);
    assert.deepEqual(f.table.map(row=>(Date.parse(row.ends_at)-Date.parse(row.starts_at))/60000), [60,60]);
    Object.assign(f.session(), { status:"complete", payment_status:"paid" });
    await f.webhook("checkout.session.completed");
    assert.equal(f.notices.size,1);
    assert.equal([...f.events.values()].filter(e=>e.description.includes("source=pt_accountability")).length,1);
    assert.equal([...f.events.values()].filter(e=>e.description.includes("follow-up PT")).length,1);
    assert.deepEqual([...f.events.values()].filter(e=>e.attendees).map(e=>(Date.parse(e.end.dateTime)-Date.parse(e.start.dateTime))/60000).sort(), [45,45]);
    assert.equal((await (await f.checkout.status(f.session().client_reference_id)).json()).sessions.length,2);
});

test("five one-off sessions use five separate reservations and charge one main session plus four extras", async t => {
    const offered = [5, 7, 8, 9, 11].map(day => {
        const start = "2031-01-" + String(day).padStart(2, "0") + "T19:00:00.000Z";
        return { start, end: start.replace("19:00", "19:45") };
    });
    const f = await fixture(t, { price:"price_Full", mixed:true, booked:5, offered });
    assert.equal((await f.checkout.start(request({ ...goodSelection, offer:"full", starts:offered.map(slot => slot.start) }))).status, 201);
    assert.equal(f.table.length, 5);
    assert.equal(f.session().amount_total, 48500);
    Object.assign(f.session(), { status:"complete", payment_status:"paid" });
    await f.webhook("checkout.session.completed");
    assert.equal((await (await f.checkout.status(f.session().client_reference_id)).json()).sessions.length, 5);
});

test("five weekly sessions charge A$584 now including onboarding, renew one week after the chosen date, and activate credits only after payment", async t => {
    const f = await fixture(t, { price:"price_Full", weekly:true, booked:1 });
    const input = { ...goodSelection, starts:[starts[0]], offer:"full", frequency:"weekly", termsVersion:"tweed_12w_99_v2", weeklyCount:5 };
    assert.equal((await f.checkout.start(request({ ...input, weeklyCount:6 }))).status, 400);
    assert.equal((await f.checkout.start(request(input))).status, 201);
    assert.equal(f.session().amount_total, 58400);
    assert.equal(f.rpcCalls.length, 0);
    Object.assign(f.session(), { status:"complete", payment_status:"paid", subscription:"sub_fixture", customer:"cus_fixture" });
    await f.webhook("checkout.session.completed");
    const invite = [...f.events.values()].find(event => event.attendees);
    assert.match(invite.description, /45 minutes of personal training[\s\S]*separate 20-minute accountability check-in/);
    assert.equal(Date.parse(invite.end.dateTime) - Date.parse(invite.start.dateTime), 45 * 60000);
    assert([...f.notices.values()].some(n => n.text.includes("separate 20-minute accountability check-in")));
    assert.equal(f.rpcCalls[0].p_sessions, 5);
    assert.equal(f.rpcCalls[0].p_invoice, "in_first");
    assert.equal(f.notices.size, 2);
    assert([...f.notices.values()].some(notice => notice.text.includes("/book-now#weekly=")));
});

test("one-off appointments on the same date can be selected when their buffers do not overlap", async t => {
    const base = "2031-01-05T";
    const offered = ["19:00", "19:30", "20:00"].map((time, index) => ({
        start: base + time + ":00.000Z", end: base + ["19:45", "20:15", "20:45"][index] + ":00.000Z"
    }));
    const f = await fixture(t, { price:"price_Follow", quantity:2, offered });
    const booking = times => request({ ...goodSelection, offer:"followup", starts:times.map(i => offered[i].start) });
    assert.equal((await f.checkout.start(booking([0, 1]))).status, 409);
    assert.equal(f.table.length, 0);
    assert.equal((await f.checkout.start(booking([0, 2]))).status, 201);
    assert.equal(f.table.length, 2);
});
