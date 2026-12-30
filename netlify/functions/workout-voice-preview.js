// One fixed synthetic prompt. No exercise, client input or microphone data.
const { handler: verify } = require('./coaching-support-preview');
const { supabaseQuery } = require('./_lib/client-context');
const { generateElevenLabsSpeech, resolveVoiceId } = require('./_lib/elevenlabs-voice-message');
const headers = { 'Cache-Control':'private, no-store', 'Content-Type':'audio/mpeg' };
let cached, pending;
exports.handler = async event => {
    const fail = statusCode => ({ statusCode, headers, body:'' });
    if (event.httpMethod !== 'POST' || event.body || event.headers?.['x-balance-preview'] !== '1') return fail(400);
    const access = await verify({httpMethod:'GET', headers:event.headers, queryStringParameters:{replay:'1'}});
    if (access.statusCode !== 200) return fail(access.statusCode);
    const user = JSON.parse(access.body);
    if (user.userId !== '00a6605e-8edb-4917-85ba-24a23f179059' || user.adminPreview !== true) return fail(403);
    try {
        // Deduplicate repeated taps within a warm function instance.
        if (!cached) {
            pending ||= generateElevenLabsSpeech({
                text:'Yo, yo! Alright mate, first set of dumbbell bench press. Grab the twenties and aim for eight good reps. Tell me how you go.',
                voiceId:resolveVoiceId(), modelId:'eleven_flash_v2_5', outputFormat:'mp3_44100_128', supabaseQuery
            }).then(({buffer,contentType}) => {
                if (!/^audio\/mpeg/i.test(contentType) || buffer.length > 1000000) throw Error('Invalid preview');
                cached = buffer.toString('base64');
            }).finally(() => { pending = null; });
            await pending;
        }
        return {statusCode:200,headers,isBase64Encoded:true,body:cached};
    } catch { return fail(503); }
};
