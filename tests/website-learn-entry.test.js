const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('Learn presents the included ten-part series without a standalone price or checkout',()=>{
 const html=read('plant-based-fitness.html');
 const topics=html.match(/<details class="learn-curriculum">([\s\S]*?)<\/details>/)[1];
 assert.equal((topics.match(/<li>/g)||[]).length,10);
 assert.match(html,/Included with every coaching option/);
 assert.match(html,/face to face or as part of your online package/);
 assert.match(html,/Zoom as a 10-part lecture series/);
 assert.doesNotMatch(html,/data-plan=|checkout\.js|learn-course-pricing-ui|\$\d/);
});
test('campaign handoff retains source and drops unrelated private query data',()=>{const links=[{href:'https://balance.test/plant-based-challenge#summer-support'},{href:'https://balance.test/book?source=plant_based_challenge'},{href:'https://external.test/book'},{href:'https://balance.test/account'}];vm.runInNewContext(read('public-offer-links.js'),{URL,URLSearchParams,Set,location:{origin:'https://balance.test',search:'?utm_source=instagram&ad_id=123&private_email=hidden&analytics_test=1'},document:{querySelectorAll:()=>links}});for(const l of links.slice(0,2)){const u=new URL(l.href,'https://balance.test');assert.equal(u.searchParams.get('utm_source'),'instagram');assert.equal(u.searchParams.get('ad_id'),'123');assert.equal(u.searchParams.get('private_email'),null);}assert.equal(new URL(links[0].href,'https://balance.test').hash,'#summer-support');assert.equal(new URL(links[1].href,'https://balance.test').searchParams.get('source'),'plant_based_challenge');assert.equal(links[2].href,'https://external.test/book');assert.equal(links[3].href,'https://balance.test/account');});
