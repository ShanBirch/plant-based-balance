import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createPdfHandler, MAX_BYTES, marker } from '../netlify/functions/_lib/private-dm-pdf.mjs';

const owner = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const recipient = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const stranger = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const key = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const origin = 'https://balance.example';
const pdf = '%PDF-1.4\n% Dummy fixture, no client data\n%%EOF\n';

function rig({ insertStatus = 201 } = {}) {
    const objects = new Map(), rows = [];
    let blobReads = 0;
    const store = {
        async set(id, data, { metadata, onlyIfNew }) {
            assert.equal(onlyIfNew, true);
            if (objects.has(id)) return { modified: false };
            objects.set(id, { data, metadata });
            return { modified: true };
        },
        async delete(id) { objects.delete(id); },
        async getMetadata(id) { return objects.get(id); },
        async get(id) { blobReads++; return objects.get(id)?.data; }
    };
    const handler = createPdfHandler({
        supabaseUrl: 'https://database.example', apiKey: 'test-anon-key',
        allowedHosts: new Set(['balance.example']), uuid: () => key, getStore: () => store,
        async fetcher(raw, init) {
            const url = new URL(raw), user = init.headers.authorization.slice('Bearer '.length);
            assert.equal(init.headers.apikey, 'test-anon-key');
            if (url.pathname === '/auth/v1/user') {
                return [owner, recipient, stranger].includes(user) ? Response.json({ id: user }) : new Response('', { status: 401 });
            }
            assert.equal(url.pathname, '/rest/v1/nudges');
            if (init.method === 'POST') {
                if (insertStatus !== 201) return new Response('', { status: insertStatus });
                const row = JSON.parse(init.body);
                assert.equal(row.sender_id, user);
                rows.push(row);
                return new Response(null, { status: 201 });
            }
            const message = url.searchParams.get('message').slice(3);
            return Response.json(rows.filter(r => r.message === message && (r.sender_id === user || r.receiver_id === user)));
        }
    });
    const upload = (opts = {}) => handler(new Request((opts.origin || origin) + '/api/private-dm-pdf?recipient=' + (opts.recipient || recipient), {
        method: 'POST', headers: {
            Authorization: 'Bearer ' + (opts.token || owner), 'Content-Type': opts.type || 'application/pdf',
            'X-Balance-PDF-Name': opts.filename || 'Certificate.pdf', ...(opts.headers || {})
        }, body: opts.body ?? pdf
    }));
    const download = token => handler(new Request(origin + '/api/private-dm-pdf?id=' + key, {
        headers: token ? { Authorization: 'Bearer ' + token } : {}
    }));
    return { upload, download, rows, objects, blobReads: () => blobReads };
}

test('one dummy PDF round-trips byte-for-byte to sender and intended recipient only', async () => {
    const r = rig();
    assert.equal((await r.upload()).status, 201);
    assert.deepEqual(r.rows, [{ sender_id: owner, receiver_id: recipient, message: marker(key) }]);
    assert.equal((await r.download()).status, 401);
    assert.equal((await r.download(stranger)).status, 404);
    assert.equal(r.blobReads(), 0);
    for (const user of [recipient, owner]) {
        const response = await r.download(user);
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('Content-Type'), 'application/pdf');
        assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
        assert.equal(response.headers.get('Content-Disposition'), 'attachment; filename="Certificate.pdf"');
        assert.equal(await response.text(), pdf);
    }
});
test('an unpublished or copied marker cannot grant a third person document access', async () => {
    const r = rig();
    assert.equal((await r.upload()).status, 201);
    r.rows.push({ sender_id: owner, receiver_id: stranger, message: marker(key) });
    assert.equal((await r.download(stranger)).status, 404);
    r.rows.shift();
    assert.equal((await r.download(recipient)).status, 404);
    assert.equal((await r.download(owner)).status, 404);
    assert.equal(r.blobReads(), 0);
});
test('preview hosts, unverified users, foreign origins, unreadable files and big files fail closed', async () => {
    const r = rig();
    assert.equal((await r.upload({ origin: 'https://preview.example' })).status, 404);
    assert.equal((await r.upload({ token: 'invalid' })).status, 401);
    assert.equal((await r.upload({ headers: { Origin: 'https://other.example' } })).status, 403);
    assert.equal((await r.upload({ recipient: owner })).status, 400);
    assert.equal((await r.upload({ body: '<html>not a PDF</html>' })).status, 422);
    assert.equal((await r.upload({ body: '%PDF-1.4\nmissing trailer' })).status, 422);
    assert.equal((await r.upload({ type: 'image/png' })).status, 415);
    assert.equal((await r.upload({ filename: '..%2Fcertificate.pdf' })).status, 400);
    assert.equal((await r.upload({ body: new Uint8Array(MAX_BYTES + 1) })).status, 422);
    assert.equal(r.objects.size, 0);
});
test('a denied insert removes the unpublished object and sends nothing', async () => {
    const r = rig({ insertStatus: 403 });
    assert.equal((await r.upload()).status, 403);
    assert.equal(r.rows.length, 0);
    assert.equal(r.objects.size, 0);
});
test('dashboard private chooser, auth upload and download work with mocked browser controls', async () => {
    const html = readFileSync(new URL('../dashboard.html', import.meta.url), 'utf8');
    const source = readFileSync(new URL('../js/dashboard/dashboard-script-6-ai_coach_draft_mode_logic_auth.js', import.meta.url), 'utf8');
    assert.match(html, /id="dm-photo-input" multiple accept="image\/\*,application\/pdf,.pdf"[^>]*handleDmAttachment/);
    assert.match(html, /id="gc-photo-input" accept="image\/\*"/);
    assert.equal((html.match(/Share PDFs in Inbox/g) || []).length, 2);
    assert.match(source, /data-dm-pdf-id="\$\{pdfMatch\[1\]\}"/);
    const htmlScripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
    let parsed = 0;
    for (const [, attrs, code] of htmlScripts) {
        if (code.includes('Share PDFs in Inbox') && !/src=/i.test(attrs)) { new vm.Script(code); parsed++; }
    }
    assert.equal(parsed, 2);
    const begin = source.indexOf('let dmPdfSending = false;');
    const end = source.indexOf('// Send a photo attachment in a chat', begin);
    assert.ok(begin > 0 && end > begin);
    const r = rig();
    const button = { disabled: false, dataset: { dmPdfId: key } };
    const notices = [], clicked = [];
    let current = owner, photo = 0, refreshed = 0;
    const sandbox = {
        window: { openBalancePdf: async (blob, name) => { assert.equal(await blob.text(), pdf); clicked.push(name); }, currentUser: { id: owner }, supabaseClient: { auth: { getSession: async () => ({ data: { session: { access_token: current, user: { id: current } } } }) } } },
        currentDMRecipient: { id: recipient, name: 'Fixture client' },
        document: {
            getElementById: () => button, body: { appendChild() {} },
            createElement: () => ({ click() { clicked.push(this.download); }, remove() {} })
        },
        URL: { createObjectURL: () => 'blob:fixture', revokeObjectURL() {} },
        setTimeout() {},
        showToast: msg => notices.push(msg),
        loadDirectMessages: async id => { assert.equal(id, recipient); refreshed++; },
        sendChatPhoto: async () => { photo++; },
        fetch: async (path, options) => options.method === 'POST'
            ? r.upload({ token: current, body: options.body, filename: options.headers['X-Balance-PDF-Name'] })
            : r.download(current)
    };
    vm.createContext(sandbox);
    vm.runInContext(source.slice(begin, end), sandbox);
    const file = new File([pdf], 'Certificate.pdf', { type: 'application/pdf' });
    await sandbox.window.handleDmAttachment({ files: [file], value: 'selected' });
    assert.equal(r.rows.length, 0);
    sandbox.window.clearPendingDmPdf();
    await sandbox.window.sendPendingDmPdf();
    assert.equal(r.rows.length, 0);
    await sandbox.window.handleDmAttachment({ files: [file], value: 'selected' });
    await sandbox.window.sendPendingDmPdf();
    assert.equal(r.rows.length, 1);
    assert.equal(refreshed, 1);
    await sandbox.window.handleDmAttachment({ files: [new File(['photo'], 'photo.jpg', { type: 'image/jpeg' })] });
    assert.equal(photo, 1);
    current = recipient;
    await sandbox.window.downloadDmPdf(button);
    assert.deepEqual(clicked, ['Certificate.pdf']);
    assert.deepEqual(notices, ['PDF sent.']);
});
