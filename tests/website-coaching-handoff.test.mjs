import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sendWebsiteCoachingHandoff } from '../netlify/edge-functions/lib/website-coaching-handoff.js';

function fixture() {
    const metadata = { signup_source: 'website_online_coaching', balance_plan: 'standard_voice_coaching_weekly', user_id: 'member' };
    const subscription = { id: 'sub_fixture', status: 'active', metadata: {...metadata} };
    const invoice = { status: 'paid', billing_reason: 'subscription_create', amount_paid: 7500 };
    const syncResult = { patchedUsers: [{ id: 'member', email: 'member@example.test' }] };
    const env = new Map([['RESEND_API_KEY','fixture'],['BOOKING_EMAIL_FROM','from@example.test'],['BOOKING_NOTIFY_EMAIL','coach@example.test']]);
    const requests = [];
    const stripe = { subscriptions: {
        retrieve: async () => ({ ...subscription, metadata: { ...metadata } }),
        update: async (id, data) => Object.assign(metadata, data.metadata)
    }};
    return { args: { stripe, subscription, invoice, syncResult, env, fetcher: async (url, request) => {
        requests.push({ url, ...request, body: JSON.parse(request.body) });
        return { ok: true };
    } }, requests, metadata };
}

test('website coaching sends both download and coach notification emails after initial paid account binding', async () => {
    const { args, requests } = fixture();
    await sendWebsiteCoachingHandoff(args);
    assert.equal(requests.length, 2);
    assert.deepEqual(requests[0].body.to, ['member@example.test']);
    assert.match(requests[0].body.text, /apps\.apple\.com/);
    assert.match(requests[0].body.text, /play\.google\.com/);
    assert.deepEqual(requests[1].body.to, ['coach@example.test']);
    assert.notEqual(requests[0].headers['Idempotency-Key'], requests[1].headers['Idempotency-Key']);
    await sendWebsiteCoachingHandoff(args);
    assert.equal(requests.length, 2);
});

test('no email for renewals, unpaid invoices, or app-origin coaching', async () => {
    for (const change of ['renewal','unpaid','app']) {
        const { args, requests } = fixture();
        if (change === 'renewal') args.invoice.billing_reason = 'subscription_cycle';
        if (change === 'unpaid') args.invoice.status = 'open';
        if (change === 'app') delete args.subscription.metadata.signup_source;
        await sendWebsiteCoachingHandoff(args);
        assert.equal(requests.length, 0);
    }
});

test('retry only sends the missing email after partial acceptance', async () => {
    const { args, requests, metadata } = fixture();
    const success = args.fetcher;
    args.fetcher = async (url, request) => {
        if (JSON.parse(request.body).to[0] === 'coach@example.test') return { ok: false };
        return success(url, request);
    };
    await assert.rejects(sendWebsiteCoachingHandoff(args), /rejected/);
    assert.equal(metadata.website_coaching_client_email, 'accepted');
    args.fetcher = success;
    await sendWebsiteCoachingHandoff(args);
    assert.equal(requests.length, 2);
    assert.deepEqual(requests[1].body.to, ['coach@example.test']);
});
