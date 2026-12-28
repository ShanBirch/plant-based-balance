const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const downloadScript = fs.readFileSync('balance-app-download.js', 'utf8');
const coachingScript = fs.readFileSync('online-coaching.js', 'utf8');
const apple = 'https://apps.apple.com/app/balance-fitness-gamified/id6761238161';
const google = 'https://play.google.com/store/apps/details?id=com.fitgotchi.app';

test('the download CTA selects the store for mobile devices, with a choice page on desktop', () => {
    for (const [navigator, expected] of [
        [{ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' }, apple],
        [{ userAgent: 'Mozilla/5.0 (Linux; Android 15)' }, google],
        [{ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X)', platform: 'MacIntel', maxTouchPoints: 5 }, apple],
        [{ userAgent: 'Mozilla/5.0 (Windows NT 10.0)', userAgentData: { platform: 'Windows' } }, '/download-balance.html']
    ]) {
        const link = { href: '/download-balance.html' };
        vm.runInNewContext(downloadScript, { navigator, document: { getElementById: () => link } });
        assert.equal(link.href, expected);
    }
});

async function renderCheckout(membership, session = { user: { id: 'member' }, access_token: 'fixture' }) {
    const elements = Object.fromEntries(['coaching-practice', 'coaching-status', 'coaching-account', 'coaching-manage', 'coaching-switch', 'coaching-agreement'].map(id => [id, {
        hidden: true,
        textContent: '',
        addEventListener() {},
        querySelector() { return {}; }
    }]));
    vm.runInNewContext(coachingScript, {
        document: { getElementById: id => elements[id] },
        window: { addEventListener() {}, supabaseClient: { auth: { getSession: async () => ({ data: { session } }) } } },
        fetch: async () => ({ ok: true, json: async () => membership })
    });
    await new Promise(resolve => setImmediate(resolve));
    return elements;
}

test('public checkout explains account restrictions and preserves normal checkout eligibility', async () => {
    const catalog = [{ key: 'voice', ready: true, termsVersion: 'standard_voice_7500_12w_99_20261227_v2' }];
    const testAccount = await renderCheckout({ catalog, isTest: true, canBuy: false });
    assert.match(testAccount['coaching-status'].textContent, /test account/);
    assert.equal(testAccount['coaching-switch'].hidden, false);
    assert.equal(testAccount['coaching-agreement'].hidden, true);
    assert.equal(testAccount['coaching-practice'].hidden, false);

    const customer = await renderCheckout({ catalog, canBuy: true, isTest: false });
    assert.equal(customer['coaching-agreement'].hidden, false);
    assert.equal(customer['coaching-switch'].hidden, true);

    const signedOut = await renderCheckout({}, null);
    assert.equal(signedOut['coaching-account'].hidden, false);

    const existing = await renderCheckout({ catalog, hasBilling: true, canBuy: false });
    assert.equal(existing['coaching-manage'].hidden, false);
});
