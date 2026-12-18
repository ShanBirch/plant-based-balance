const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const MAX_BYTES = 4 * 1024 * 1024;
export const marker = id => '[PDF:' + id + ']';
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
const fail = (status, error) => Response.json({ error }, { status, headers });

function pdfName(value) {
    try {
        const name = decodeURIComponent(value || '').trim();
        if (!/\.pdf$/i.test(name) || name.length > 130 || /[\x00-\x1f\x7f/\\]/.test(name)) return '';
        return (name.slice(0, -4).replace(/[^a-zA-Z0-9 ._-]/g, '_').trim() || 'Balance-document') + '.pdf';
    } catch { return ''; }
}

async function readPdf(request) {
    if (Number(request.headers.get('content-length')) > MAX_BYTES) return null;
    const reader = request.body?.getReader();
    if (!reader) return null;
    const parts = [];
    let size = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_BYTES) { await reader.cancel(); return null; }
        parts.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const part of parts) { bytes.set(part, offset); offset += part.byteLength; }
    const decode = new TextDecoder();
    if (!/^%PDF-[12]\.\d(?:\r|\n)/.test(decode.decode(bytes.slice(0, 12)))) return null;
    return /%%EOF\s*$/.test(decode.decode(bytes.slice(-1024))) ? bytes : null;
}

export function createPdfHandler({ supabaseUrl, apiKey, getStore, fetcher = fetch, uuid = () => crypto.randomUUID(), allowedHosts }) {
    return async request => {
        const url = new URL(request.url);
        if (!allowedHosts.has(url.hostname)) return fail(404, 'Not found.');
        if (request.method !== 'GET' && request.method !== 'HEAD' && request.method !== 'POST') return fail(405, 'Method not allowed.');
        if (request.method === 'POST' && request.headers.has('origin') && request.headers.get('origin') !== url.origin) {
            return fail(403, 'Request must come from Balance.');
        }
        const authorization = request.headers.get('authorization') || '';
        if (!/^Bearer [^\s]+$/i.test(authorization)) return fail(401, 'Sign in to Balance first.');
        if (!supabaseUrl || !apiKey) return fail(503, 'PDF attachments are temporarily unavailable.');
        const authHeaders = { apikey: apiKey, authorization };
        try {
            const auth = await fetcher(supabaseUrl + '/auth/v1/user', { headers: authHeaders });
            if (!auth.ok) return fail(auth.status >= 500 || auth.status === 429 ? 503 : 401, 'Could not verify your sign-in.');
            const user = await auth.json();
            if (!UUID.test(user?.id) || user.is_anonymous === true) return fail(401, 'Sign in to Balance first.');
            if (request.method === 'GET' || request.method === 'HEAD') {
                const id = url.searchParams.get('id') || '';
                if (!UUID.test(id)) return fail(404, 'PDF not found.');
                const lookup = new URL(supabaseUrl + '/rest/v1/nudges');
                lookup.searchParams.set('select', 'sender_id,receiver_id');
                lookup.searchParams.set('message', 'eq.' + marker(id));
                lookup.searchParams.set('or', '(sender_id.eq.' + user.id + ',receiver_id.eq.' + user.id + ')');
                lookup.searchParams.set('limit', '4');
                const result = await fetcher(lookup, { headers: authHeaders });
                if (!result.ok) return fail(503, 'Could not open this PDF.');
                const rows = await result.json();
                if (!Array.isArray(rows) || !rows.some(row => row.sender_id === user.id || row.receiver_id === user.id)) {
                    return fail(404, 'PDF not found.');
                }
                const store = getStore();
                const meta = await store.getMetadata(id);
                const info = meta?.metadata;
                if (!info || (info.sender !== user.id && info.receiver !== user.id) ||
                    !rows.some(row => row.sender_id === info.sender && row.receiver_id === info.receiver)) {
                    return fail(404, 'PDF not found.');
                }
                const bytes = request.method === 'HEAD' ? null : await store.get(id, { type: 'arrayBuffer' });
                if (request.method !== 'HEAD' && !bytes) return fail(404, 'PDF not found.');
                const filename = pdfName(encodeURIComponent(info.filename || '')) || 'Balance-document.pdf';
                return new Response(bytes, { headers: {
                    ...headers, 'Content-Type': 'application/pdf', 'Content-Security-Policy': 'sandbox',
                    'Content-Disposition': 'attachment; filename="' + filename + '"', 'X-Balance-PDF-Name': filename
                } });
            }

            const recipient = url.searchParams.get('recipient') || '';
            if (!UUID.test(recipient) || recipient === user.id) return fail(400, 'Choose a private conversation first.');
            if (request.headers.get('content-type')?.toLowerCase() !== 'application/pdf') return fail(415, 'Choose a PDF file.');
            const filename = pdfName(request.headers.get('x-balance-pdf-name'));
            if (!filename) return fail(400, 'Choose a file with a .pdf name.');
            const bytes = await readPdf(request);
            if (!bytes) return fail(422, 'Choose a valid PDF under 4 MB.');
            const id = uuid();
            const store = getStore();
            const saved = await store.set(id, bytes.buffer, { onlyIfNew: true, metadata: { sender: user.id, receiver: recipient, filename } });
            if (!saved.modified) return fail(503, 'Could not prepare the PDF.');
            // Preserve nudges RLS: the caller's JWT, never a service-role bearer, authorizes insertion.
            const sent = await fetcher(supabaseUrl + '/rest/v1/nudges', {
                method: 'POST',
                headers: { ...authHeaders, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
                body: JSON.stringify({ sender_id: user.id, receiver_id: recipient, message: marker(id) })
            });
            if (!sent.ok) {
                if ([400, 401, 403, 409, 422].includes(sent.status)) {
                    await store.delete(id).catch(() => {});
                    return fail(403, 'The PDF could not be sent to this conversation.');
                }
                return fail(503, 'Could not confirm the send. Check the conversation before trying again.');
            }
            return Response.json({ id }, { status: 201, headers });
        } catch {
            return fail(503, request.method === 'POST' ? 'Could not confirm the send. Check the conversation before trying again.' : 'Could not open this PDF.');
        }
    };
}
