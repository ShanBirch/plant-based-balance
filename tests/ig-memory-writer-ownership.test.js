const assert = require('node:assert/strict');

process.env.SUPABASE_URL = 'https://fixture.invalid';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'fixture';
process.env.GEMINI_API_KEY = 'fixture';
process.env.AI_PROVIDER = 'gemini';
delete process.env.GEMINI_DISABLED;
delete process.env.GOOGLE_AI_DISABLED;

const { handler } = require('../netlify/functions/extract-ig-thread-memory');
const thread = {
    id: '10000000-0000-4000-8000-000000000001',
    channel: 'instagram',
    custom_data: { bot_account: 'shan_n_sunny', preserved: true },
    last_inbound_at: '2026-12-10T03:10:00Z',
};
const inbound = { id: '10000000-0000-4000-8000-000000000002',
    created_at: thread.last_inbound_at, direction: 'in', text: 'I train at home.' };
const body = (value, status = 200) => new Response(JSON.stringify(value), { status });
const missing = () => body({ code: 'PGRST202' }, 404);

async function testRun({ writer = 'hosted', migration = true, required = false, commit = 'committed' } = {}) {
    const calls = [];
    process.env.INSTAGRAM_MEMORY_WRITER_GUARD_REQUIRED = String(required);
    global.fetch = async (value, options = {}) => {
        const url = new URL(value);
        const method = options.method || 'GET';
        calls.push([method, url.pathname]);
        if (url.hostname === 'generativelanguage.googleapis.com') {
            return body({ candidates: [{ content: { parts: [{ text: JSON.stringify({
                personal_context_updates: 'Trains at home.',
                conversation_summary_updates: 'The lead trains at home.',
            }) }] } }] });
        }
        assert.equal(url.hostname, 'fixture.invalid');
        switch (url.pathname) {
            case '/rest/v1/ig_threads':
                if (method === 'PATCH') return body([thread]);
                return body([thread]);
            case '/rest/v1/ig_messages':
                return body([inbound]);
            case '/rest/v1/rpc/ig_memory_writer_owner':
                // Exercise the per-thread recheck when the account prefilter observed the prior owner.
                return migration ? body({ writer: 'hosted', writer_version: '2' }) : missing();
            case '/rest/v1/rpc/ig_memory_job_snapshot':
                return migration ? body({ writer, writer_version: '3', thread_row_version: '7', thread }) : missing();
            case '/rest/v1/rpc/apply_local_instagram_memory': {
                const job = JSON.parse(options.body).p_job;
                assert.equal(job.writer, 'hosted');
                assert.equal(job.writer_version, '3');
                assert.equal(job.thread_row_version, '7');
                assert.equal(job.compaction.last_compacted_event_key, 'ig:' + inbound.id);
                return body({ status: commit });
            }
            default:
                assert.fail('unexpected fake request: ' + url.pathname);
        }
    };
    const response = await handler({});
    return { data: JSON.parse(response.body), calls };
}

async function main() {
    let run = await testRun({ writer: 'windows' });
    assert.equal(run.calls.filter(([, path]) => path.includes('generateContent')).length, 0);
    assert.equal(run.calls.some(([, path]) => path.endsWith('apply_local_instagram_memory')), false);

    run = await testRun({ commit: 'writer_changed' });
    assert.equal(run.data.changed, 0);
    assert.equal(run.calls.some(([method]) => method === 'PATCH'), false);

    run = await testRun();
    assert.equal(run.data.changed, 1);
    assert.equal(run.calls.some(([method]) => method === 'PATCH'), false);

    run = await testRun({ migration: false });
    assert.equal(run.data.changed, 1);
    assert.equal(run.calls.some(([method]) => method === 'PATCH'), true);

    run = await testRun({ migration: false, required: true });
    assert.equal(run.data.errors, 1);
    assert.equal(run.calls.some(([, path]) => path.includes('generateContent')), false);
    assert.equal(run.calls.some(([method]) => method === 'PATCH'), false);
    console.log('Instagram memory hosted ownership tests passed');
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
