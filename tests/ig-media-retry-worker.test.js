const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');

const workerSource = fs.readFileSync('netlify/functions/ig-media-retry-worker.js', 'utf8');
const mediaSource = fs.readFileSync('netlify/functions/_lib/ig-message-media.js', 'utf8');

function harness(rows) {
    const calls = { dispatches: [], writes: [], alerts: [] };
    const staleTime = new Date(Date.now() - 20 * 60_000).toISOString();
    const mediaRows = rows.map(row => ({
        ig_thread_id: 'thread', attempt_count: 1, updated_at: staleTime,
        processing_started_at: staleTime, next_attempt_at: staleTime, ...row,
    }));
    const context = {
        async supabaseQuery(path, options) {
            if (options) {
                calls.writes.push({ path, body: options.body });
                const row = mediaRows.find(item => path.startsWith(`ig_message_media?id=eq.${item.id}&`));
                return row && !row.claim_changed ? [{ ...row, ...options.body }] : [];
            }
            if (path.includes('ig_threads.channel=eq.instagram')) {
                return mediaRows.filter(row => row.status === 'manual_review' && row.repair);
            }
            if (path.includes('or=(and')) return mediaRows.filter(row => row.status !== 'manual_review');
            if (path.startsWith('ig_message_media?')) return mediaRows;
            return [];
        },
        async insertCoachAlert(data, key) {
            calls.alerts.push({ data, key });
            return { alertId: 'manual-alert' };
        },
    };
    const shared = { Date, JSON, AbortSignal, process: { env: {} }, console: { error() {} } };
    const media = { ...shared, module: { exports: {} }, require: name => name === 'crypto' ? { randomUUID } : context };
    vm.runInNewContext(mediaSource, media);
    const worker = {
        ...shared, exports: {},
        require: name => name === './_lib/ig-message-media' ? media.module.exports : context,
        async fetch(url, options) {
            assert.match(url, /ig-media-process-background$/);
            const messageId = JSON.parse(options.body).igMessageId;
            calls.dispatches.push(messageId);
            return { ok: messageId !== 'one', status: 503 };
        },
    };
    vm.runInNewContext(workerSource, worker);
    return { calls, rows: mediaRows, media: media.module.exports, run: async () => JSON.parse((await worker.exports.handler()).body) };
}

test('the scheduled retry recovers the exact stale lease and dispatches each message once', async () => {
    const { run, calls } = harness([
        { id: 'a', ig_message_id: 'one', status: 'processing' },
        { id: 'b', ig_message_id: 'one', status: 'received' },
        { id: 'c', ig_message_id: 'two', status: 'retry_wait' },
        { id: 'd', ig_message_id: 'raced', status: 'processing', claim_changed: true },
    ]);
    assert.deepEqual(await run(), { dispatched: 1, dispatchErrors: 1, recoveredStale: 1, heldExhausted: 0, repairedAlerts: 0 });
    assert.deepEqual(calls.dispatches, ['one', 'two']);
    assert.match(calls.writes[0].path, /status=eq[.]processing&updated_at=eq[.]/);
    assert.equal(calls.writes[0].body.status, 'retry_wait');
    assert.equal(calls.writes[0].body.processing_token, null);
    assert.equal(calls.alerts.length, 0);
});

test('an exhausted stale lease and an exhausted background claim go to manual review', async () => {
    const { run, calls, rows, media } = harness([
        { id: 'a', ig_message_id: 'one', status: 'processing', attempt_count: 516 },
        { id: 'b', ig_message_id: 'ready', status: 'retry_wait', attempt_count: 6 },
        { id: 'c', ig_message_id: 'raced', status: 'processing', attempt_count: 5, claim_changed: true },
    ]);
    assert.deepEqual(await run(), { dispatched: 0, dispatchErrors: 0, recoveredStale: 0, heldExhausted: 2, repairedAlerts: 0 });
    assert.deepEqual(calls.dispatches, []);
    assert.deepEqual(calls.alerts.map(alert => alert.key), ['ig_media_review:a', 'ig_media_review:b']);
    assert.equal(await media.claimMediaRow(rows[1]), null);
    assert(calls.alerts.every(alert => alert.data.data.public_reply_blocked === true));
    assert.equal(calls.writes.find(write => write.path.includes('id=eq.a')).body.status, 'manual_review');
});

test('empty recovery scan makes no background request', async () => {
    const { run, calls } = harness([]);
    assert.equal((await run()).dispatched, 0);
    assert.deepEqual(calls.dispatches, []);
});

test('a late draft callback cannot revive a manual media hold', async () => {
    const { calls, media } = harness([{ id: 'a', status: 'manual_review', media_kind: 'photo' }]);
    await media.markDraftAnalysis(['a'], { analyzed_kinds: ['photo'] });
    await media.markDraftDispatchFailed(['a'], 'late error');
    assert.deepEqual(calls.writes, []);
});


test('an existing hold can regain its operator alert without redispatching the draft', async () => {
    const { run, calls } = harness([{ id: 'held', ig_message_id: 'old', status: 'manual_review', attempt_count: 5, repair: true }]);
    // The primary scheduled scan only returns processing or retryable rows.
    const report = await run();
    assert.equal(report.repairedAlerts, 1);
    assert.deepEqual(calls.alerts.map(alert => alert.key), ['ig_media_review:held']);
    assert.deepEqual(calls.dispatches, []);
});
