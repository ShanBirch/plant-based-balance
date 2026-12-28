const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
test('Settings review ends after setup without starting or resuming the app tour',()=>{
 const sandbox=fs.readFileSync('js/dashboard/pbb-onboarding-replay-sandbox.js','utf8');assert.doesNotMatch(sandbox,/startFeatureTour\(/);assert.match(sandbox,/balance_preview_complete/);
 const parent=fs.readFileSync('onboarding-replay.js','utf8');assert.match(parent,/frame.remove\(\);status.hidden=false/);assert.match(parent,/Onboarding review complete/);
});
test('canonical guided tour script is executable outside the deferred HTML template',()=>{
 const html=fs.readFileSync('dashboard.html','utf8'),start=html.indexOf('id="tmpl-onboarding"'),close=html.indexOf('</script>',start),tour=html.indexOf('  function getMetaPreviewStrengthDayIndex');assert.ok(close>start&&close<tour);const script=html.lastIndexOf('<script>',tour);assert.ok(script>close);new vm.Script(html.slice(script+8,html.indexOf('</script>',script)));
});
test('existing Settings onboarding action routes only Shannon into safe review and preserves other members',()=>{
 let button={},destination=null,restarts=0;const c={document:{getElementById:()=>button,addEventListener(){}},location:{search:'',assign:v=>destination=v},history:{},URLSearchParams};c.window={currentUser:{id:'00a6605e-8edb-4917-85ba-24a23f179059'},initOnboardingWizard:()=>restarts++,addEventListener(){}};
 vm.runInNewContext(fs.readFileSync('js/dashboard/pbb-onboarding-review-entry.js','utf8'),c);c.window.openOnboardingReview();assert.equal(destination,'/onboarding-replay.html');assert.equal(restarts,0);c.window.currentUser={id:'existing-member'};c.window.openOnboardingReview();assert.equal(restarts,1);
 const html=fs.readFileSync('dashboard.html','utf8');assert.equal((html.match(/id="settings-onboarding-review"/g)||[]).length,1);assert.match(html,/onclick="openOnboardingReview\(\)"/);
});
test('the actual dashboard runs in an opaque frame behind exact administrator access',()=>{const p=fs.readFileSync('onboarding-replay.js','utf8');assert.match(p,/fetch\('\/dashboard\.html\?onboarding_source=1'/);assert.match(p,/setAttribute\('sandbox','allow-scripts'\)/);assert.match(p,/connect-src 'none'/);assert.match(p,/form-action 'none'/);assert.match(p,/worker-src 'none'/);assert.doesNotMatch(p,/allow-same-origin|session\.access_token.*srcdoc/);assert.match(p,/event\.source!==frame\.contentWindow/);assert.match(p,/method:'GET',credentials:'omit'/);assert.match(fs.readFileSync('coaching-support-preview.html','utf8'),/dashboard\.html\?onboarding_replay=1/);});
test('preview writes stay in memory and cannot use the original storage, auth or transports',async()=>{let realWrites=0;const original={getItem:()=>null,setItem:()=>realWrites++};const doc={addEventListener(){},querySelector(){return null;}};const c={document:doc,navigator:{},localStorage:original,sessionStorage:original,crypto:require('node:crypto').webcrypto,Response,URL,MessageChannel,setTimeout:()=>0,setInterval:()=>0,clearInterval(){},addEventListener(){},fetch:()=>{realWrites++;},parent:{postMessage(){}}};c.window=c;vm.createContext(c);vm.runInContext(fs.readFileSync('js/dashboard/pbb-onboarding-replay-sandbox.js','utf8'),c);c.localStorage.setItem('onboardingComplete','true');const client=c.supabase.createClient();await client.auth.updateUser({data:{balance_app_tour_completed_at:'fixture'}});const u=await client.from('users').update({onboarding_complete:true}).eq('id',c.BalanceOnboardingReplay.uid).select().single();assert.equal(u.data.onboarding_complete,true);await client.rpc('save_coaching_support_preferences',{p_morning:true,p_after_session:false,p_tone:'direct'});assert.equal((await c.fetch('/api/booking',{method:'POST'})).status,503);assert.equal(c.navigator.sendBeacon('/api/booking','fixture'),false);await assert.rejects(c.navigator.serviceWorker.register('/sw.js'));assert.equal(realWrites,0);assert.notEqual((await client.auth.getSession()).data.session.access_token,'real-session');});

test('a synchronous wizard launch reports ready on the same check, even without dashboard startup',()=>{
 const events={},messages=[],ticks=[];
 let active=false;
 const wizard={classList:{contains:name=>name==='active'&&active}};
 const document={
  addEventListener:(name,fn)=>(events[name]??=[]).push(fn),
  getElementById:id=>id==='onboarding-wizard'?wizard:null,
  querySelector:selector=>selector==='[data-replay-label]'?{}:null
 };
 const c={document,navigator:{},parent:{postMessage:m=>messages.push(m.type)},
  setInterval:fn=>ticks.push(fn),setTimeout(){},clearInterval(){},addEventListener(){},
  initOnboardingWizard(){active=true;}};
 c.window=c;
 vm.runInNewContext(fs.readFileSync('js/dashboard/pbb-onboarding-replay-sandbox.js','utf8'),c);
 events.DOMContentLoaded.forEach(fn=>fn());
 ticks.forEach(fn=>fn());
 assert.deepEqual(messages,['balance_preview_ready']);
 events.pbbInitComplete.forEach(fn=>fn());
 assert.deepEqual(messages,['balance_preview_ready']);
});
