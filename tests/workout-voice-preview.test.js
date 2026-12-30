const {test} = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
test('preview gates the fixed cue, accepts no body and shares only generated audio',async t=>{
    const load = Module._load;
    let allowed=false, calls=0;
    Module._load=function(name,...rest){
        if (name==='./_lib/client-context') return {supabaseQuery:async()=>[]};
        if (name==='./coaching-support-preview') return {handler:async e=>{
            assert.equal(e.queryStringParameters.replay,'1');
            return {statusCode:200,body:JSON.stringify({adminPreview:true,userId:allowed?'00a6605e-8edb-4917-85ba-24a23f179059':'other'})};
        }};
        return load.call(this,name,...rest);
    };
    const {handler}=require('../netlify/functions/workout-voice-preview');
    Module._load=load;
    const event={httpMethod:'POST',headers:{'x-balance-preview':'1'}};
    t.mock.method(global,'fetch',async (url,opts)=>{
        calls++;
        assert.ok(url.startsWith('https://api.elevenlabs.io/v1/text-to-speech/'));
        assert.match(JSON.parse(opts.body).text,/Grab the twenties/);
        return new Response('synthetic',{headers:{'content-type':'audio/mpeg'}});
    });
    assert.equal((await handler(event)).statusCode,403);
    allowed=true;
    assert.equal((await handler({...event,body:'test'})).statusCode,400);
    process.env.ELEVENLABS_API_KEY='mock';
    const results=await Promise.all([handler(event),handler(event)]);
    assert.equal(calls,1);
    assert.equal(Buffer.from(results[0].body,'base64').toString(),'synthetic');
    allowed=false;
    assert.equal((await handler(event)).statusCode,403);
});
