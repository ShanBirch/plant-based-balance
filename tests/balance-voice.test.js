const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const owner = '00a6605e-8edb-4917-85ba-24a23f179059';
const access = require('../netlify/functions/coaching-support-preview');
const handler = import('../netlify/modern-functions/balance-voice.mts').then(x=>x.default);

test('planner refuses missing, failed and other-account access before inference',async t=>{
    const run = await handler;
    t.mock.method(global,'fetch',()=>{throw Error('Unexpected inference');});
    const request = token=>new Request('https://app.invalid/',{method:'POST',body:'{}',headers:{authorization:token}});
    assert.equal((await run(request(''))).status,401);
    const verify = t.mock.method(access,'handler',async()=>({statusCode:403}));
    assert.equal((await run(request('Bearer fake'))).status,403);
    verify.mock.mockImplementation(async()=>({statusCode:200,body:JSON.stringify({userId:'other',adminPreview:true})}));
    assert.equal((await run(request('Bearer fake'))).status,403);
    assert.equal(global.fetch.mock.calls.length,0);
});

test('only a single bounded, typed call can leave the private server',async t=>{
    const run = await handler;
    t.mock.method(access,'handler',async event=>{
        assert.equal(event.queryStringParameters.replay,'1');
        assert.equal(event.headers.authorization,'Bearer synthetic');
        return {statusCode:200,body:JSON.stringify({userId:owner,adminPreview:true})};
    });
    process.env.OPENAI_API_KEY='test-provider';
    const call = (name,args)=>({type:'function_call',name,arguments:JSON.stringify(args)});
    let output;
    t.mock.method(global,'fetch',async(url,options)=>{
        assert.equal(url,'https://api.openai.com/v1/responses');
        const body=JSON.parse(options.body);
        assert.equal(body.store,false);
        assert.equal(body.parallel_tool_calls,false);
        assert.ok(body.tools.every(x=>x.strict && !x.parameters.additionalProperties));
        assert.ok(!options.body.includes('synthetic') && !options.body.includes(owner));
        return Response.json({status:'completed',output});
    });
    const send = (text='take me to training',widget=false)=>run(new Request('https://app.invalid/',{
        method:'POST',headers:{authorization:'Bearer synthetic'},
        body:JSON.stringify({text,userId:owner,context:{session:'synthetic',widget}})
    }));
    assert.equal((await send('x'.repeat(801))).status,400);
    const ok = call('open',{screen:'today-workout'});
    for (output of [
        [ok,ok],[],[call('sql',{query:'test'})],[call('open',{screen:'admin'})],
        [call('meal',{description:'toast',slot:'auto',day:'today',userId:'other'})],
        [call('weight',{amount:-1,day:'today',unit:'kg'})],
        ...[[{reps:3,kg:501}],[{reps:0,kg:null}],Array(21).fill({reps:5,kg:10})].map(rows=>
            [call('sets',{rows,exercise:'Press',append:false})])
    ]) assert.equal((await send()).status,503);
    output=[ok];
    const res=await send();
    assert.equal(res.status,200);
    assert.match(res.headers.get('cache-control'),/no-store/);
    assert.deepEqual(await res.json(),{tool:'open',args:{screen:'today-workout'}});
    for(const metric of ['nutrition','weight','burn','intake','sleep','volume','steps','demo']){
        const args={metric,exercise:'',period:'default'};
        output=[call('display',args)];
        assert.equal((await send('show me my '+metric)).status,503);
        assert.deepEqual(await (await send('show me my '+metric,true)).json(),{tool:'display',args});
    }
    output=[call('display',{metric:'demo',exercise:'',period:'default',url:'https://example.org'})];
    assert.equal((await send('show me how',true)).status,503);
    delete process.env.OPENAI_API_KEY;
});

test('late plans, denied tools, and a changed session never write',async()=>{
    let current=owner, allowed=true, writes=0;
    const window={currentUser:{id:owner},supabaseClient:{auth:{
        getSession:async()=>({data:{session:{user:{id:current},access_token:'test'}}})
    },from(){writes++}}};
    let onRequest=()=>{allowed=false};
    const ctx=vm.createContext({window,AbortSignal,fetch:async()=>{
        onRequest();
        return Response.json({tool:'weight',args:{unit:'kg',amount:72,day:'today'}});
    }});
    vm.runInContext(fs.readFileSync('js/dashboard/voice-tools.js','utf8'),ctx);
    const run=()=>window.BalanceVoiceTools.run({text:'I weigh 72 kilos',valid:()=>allowed,context:{screen:'home'}});
    await assert.rejects(run());
    allowed=true;
    onRequest=()=>{current='another'};
    await assert.rejects(run());
    current=owner;
    onRequest=()=>{window.isAdminViewing=true};
    await assert.rejects(run());
    assert.equal(writes,0);
});

test('storage tool only lists the owner story folder and returns no paths',async()=>{
    const window={currentUser:{id:owner},supabaseClient:{auth:{
        getSession:async()=>({data:{session:{user:{id:owner},access_token:'test'}}})
    },storage:{from(bucket){
        assert.equal(bucket,'story-media');
        return {list:async path=>{
            assert.equal(path,owner+'/stories');
            return {data:[{id:1,name:'private.jpeg',created_at:'2026-12-18T11:12:13Z'}]};
        }};
    }}}};
    const ctx=vm.createContext({window,AbortSignal,fetch:async()=>Response.json({tool:'read',args:{topic:'story-media',day:'today'}})});
    vm.runInContext(fs.readFileSync('js/dashboard/voice-tools.js','utf8'),ctx);
    const reply=await window.BalanceVoiceTools.run({text:'when did I upload a story',valid:()=>true,context:{screen:'home'}});
    assert.match(reply,/Latest story upload/);
    assert.doesNotMatch(reply,/private|jpeg|https/);
});
