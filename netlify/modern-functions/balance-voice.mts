import preview from '../functions/coaching-support-preview.js';
import planner from '../functions/_lib/balance-voice.js';

export default async function handler(request) {
    const reply = (status, body = {}) => Response.json(body, {
        status, headers: {'Cache-Control':'private, no-store'}
    });
    if (request.method !== 'POST') return reply(405);
    const authorization = request.headers.get('authorization') || '';
    if (!/^Bearer \S+$/i.test(authorization)) return reply(401);
    const access = await preview.handler({httpMethod:'GET', headers:{authorization}, queryStringParameters:{replay:'1'}});
    if (access.statusCode !== 200) return reply(access.statusCode);
    const owner = JSON.parse(access.body);
    if (owner.adminPreview !== true || owner.userId !== '00a6605e-8edb-4917-85ba-24a23f179059') return reply(403);
    const raw = await request.text();
    if (raw.length > 12000) return reply(413);
    let input;
    try { input = planner.clean(JSON.parse(raw)); } catch { return reply(400); }
    try { return reply(200, await planner.plan(input)); }
    catch { return reply(503); } // Never echo speech, credentials or provider errors.
}
