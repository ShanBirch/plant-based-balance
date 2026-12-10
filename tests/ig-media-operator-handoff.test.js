const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');
const operator = require('../netlify/functions/_lib/codex-dm-operator');

const source = fs.readFileSync('netlify/functions/_lib/ig-message-media.js', 'utf8');
const workerSource = fs.readFileSync('netlify/functions/ig-media-process-background.js', 'utf8');
const mediaId = '12000000-0000-4000-8000-000000000001';
const messageId = '12000000-0000-4000-8000-000000000002';
const threadId = '12000000-0000-4000-8000-000000000003';
const thread = {
    id: threadId, coach_id: operator.COACH_ID, channel: 'instagram', ig_username: 'fixture',
    custom_data: { bot_account: 'shan_n_sunny' }, linked_user_id: null,
};

function fixture({ local = false } = {}) {
    const controls = { thread, source: { id: messageId, direction: 'in', manychat_message_id: 'ig_graph:fixture-mid' } };
    const row = {
        id: mediaId, ig_message_id: messageId, ig_thread_id: threadId, graph_message_id: 'fixture-mid',
        ordinal: 1, media_kind: 'audio', source_mime_type: 'audio/mp4', status: 'received',
        byte_size: 3, storage_bucket: 'ig-message-media', storage_path: 'fixture.m4a',
        updated_at: '2026-01-02T00:00:00Z', next_attempt_at: '2026-01-02T00:00:00Z', analysis: {},
    };
    let hostedCalls = 0;
    const writes = [];
    const client = {
        SUPABASE_URL: 'https://storage.invalid',
        async transcribeAudioInlineData() { hostedCalls++; return { text: 'This is a fixture.' }; },
        async verifyAudioTranscriptInlineData() { hostedCalls++; return { text: 'This is a fixture.' }; },
        async supabaseQuery(path, options) {
            if (path.startsWith('ig_threads?')) return [controls.thread];
            if (path.startsWith('ig_messages?')) return [controls.source];
            if (path.startsWith('ig_personal_contacts?')) return controls.personal ? [{}] : [];
            assert.match(path, /^ig_message_media\?/);
            if (options) {
                writes.push(options.body);
                Object.assign(row, options.body);
            }
            return [{ ...row }];
        },
    };
    const sandbox = {
        module: { exports: {} },
        require: key => key === 'crypto' ? crypto : key === './codex-dm-operator' ? operator : client,
        Buffer, console, Date, process: { env: { INSTAGRAM_WINDOWS_VOICE_REVIEW: local ? 'true' : 'false' } },
        fetch: async () => ({ ok: true, arrayBuffer: async () => new Uint8Array([1, 2, 3]) }),
    };
    vm.runInNewContext(source, sandbox);
    return { library: sandbox.module.exports, row, controls, writes, hostedCalls: () => hostedCalls };
}

test('voice deferral requires the feature flag, exact current source, own account and clear holds', async () => {
    const f = fixture({ local: true });
    const check = () => f.library.windowsVoiceOwnsReview(messageId, [f.row], f.controls.thread);
    assert.equal(await check(), true);
    f.controls.source = { ...f.controls.source, id: 'changed' };
    assert.equal(await check(), false);
    f.controls.source = { id: messageId, direction: 'in', manychat_message_id: 'ig_graph:fixture-mid' };
    f.controls.personal = true;
    assert.equal(await check(), false);
    f.controls.personal = false;
    f.controls.thread = { ...thread, custom_data: { ...thread.custom_data, acquisition_source: 'meta_ads' } };
    assert.equal(await check(), false);
    const off = fixture();
    assert.equal(await off.library.windowsVoiceOwnsReview(messageId, [off.row], thread), false);
});

test('the exact claimed voice can be preserved without calling either hosted transcription step', async () => {
    const f = fixture({ local: true });
    f.row.status = 'processing';
    await f.library.processClaimedMedia({ ...f.row }, { windowsVoiceReview: true });
    assert.equal(f.row.status, 'preserved');
    assert.equal(f.row.analysis.private_voice_review_provider, 'windows');
    assert.equal(f.row.transcript_verified, undefined);
    assert.match(f.row.sha256, /^[a-f0-9]{64}$/);
    assert.equal(f.hostedCalls(), 0);
});

test('operator intake releases only its own exact lease and retains the content classification', async () => {
    const f = fixture();
    f.row.status = 'verified';
    const token = await f.library.markDraftDispatchStarted([mediaId], { operatorHandoff: true });
    assert.equal(f.row.status, 'processing');
    assert.equal(f.row.processing_token, token);
    const callback = (source, claim = token) =>
        f.library.completeInstagramOperatorMediaHandoff(thread, messageId, source, [mediaId], claim);
    assert.equal(await callback('ig_graph:other-source'), 0);
    assert.equal(await callback('ig_graph:fixture-mid', crypto.randomUUID()), 0);
    assert.equal(f.row.status, 'processing');
    assert.equal(await callback('ig_graph:fixture-mid'), 1);
    assert.equal(f.row.status, 'verified');
    assert.equal(f.row.processing_token, null);
    assert.equal(await callback('ig_graph:fixture-mid'), 0);
});

test('the normal background entry forwards the lease only for the exact Instagram workflow', async () => {
    const seen = [];
    let operatorThread = thread;
    const library = {
        async loadMediaForMessage() { return [{ id: mediaId, status: 'received' }]; },
        async instagramMediaOperatorThread() { return operatorThread; },
        async windowsVoiceOwnsReview() { return Boolean(operatorThread); },
        async claimMediaRow() { return { id: mediaId }; },
        async processClaimedMedia(row, options) { assert.equal(options.windowsVoiceReview, Boolean(operatorThread)); },
        async buildDurableDraftPayload() { return { durableMediaIds: [mediaId] }; },
        async markDraftDispatchStarted(ids, options) {
            assert.equal(options.operatorHandoff, Boolean(operatorThread));
            return 'lease-token';
        },
    };
    const sandbox = {
        module: {}, exports: {}, require: () => library, process: { env: {} }, JSON, Date,
        fetch: async (url, options) => { seen.push(JSON.parse(options.body)); return { ok: true }; },
    };
    sandbox.module.exports = sandbox.exports;
    vm.runInNewContext(workerSource, sandbox);
    for (const scoped of [true, false]) {
        operatorThread = scoped ? thread : null;
        const response = await sandbox.exports.handler({ httpMethod: 'POST', body: JSON.stringify({ igMessageId: messageId }) });
        assert.equal(response.statusCode, 200);
    }
    assert.deepEqual(seen, [
        { durableMediaIds: [mediaId], durableMediaMessageId: messageId, durableMediaDispatchToken: 'lease-token' },
        { durableMediaIds: [mediaId] },
    ]);
});
