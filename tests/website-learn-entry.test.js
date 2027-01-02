const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('Learn presents both Learn paths and flexible delivery without a blanket inclusion or checkout claim', () => {
 const html = read('plant-based-fitness.html');
 const topics = html.match(/<ol class="learn-topic-list"[^>]*>([\s\S]*?)<\/ol>/)[1];
 assert.equal((topics.match(/<li>/g) || []).length, 12);
 assert.deepEqual([...topics.matchAll(/<h3>(.*?)<\/h3>/g)].map(m=>m[1]),require('../lib/learn-curriculum').weeks('twelve_v1').map(w=>w.title));
 assert.equal((topics.match(/Coaching upgrade/g)||[]).length,2);
 assert.match(html,/50 lessons over 10 weeks.*60 lessons in 12 weeks/);
 assert.match(html, /<h1[^>]*>How the brain learns/);
 assert.match(html, /href="#topics">See all 12 weeks/);
 assert.match(html, /At your own pace[\s\S]*?face to face or live over Zoom/);
 assert.match(html, /<video controls playsinline preload="metadata"[\s\S]*?brain-mri-slices\.mp4/);
 assert.doesNotMatch(html, /Included with every coaching option|data-plan=|checkout\.js|learn-course-pricing-ui|\$\d/);
});
test('campaign handoff retains source and drops unrelated private query data',()=>{const links=[{href:'https://balance.test/plant-based-challenge#summer-support'},{href:'https://balance.test/book?source=plant_based_challenge'},{href:'https://external.test/book'},{href:'https://balance.test/account'}];vm.runInNewContext(read('public-offer-links.js'),{URL,URLSearchParams,Set,location:{origin:'https://balance.test',search:'?utm_source=instagram&ad_id=123&private_email=hidden&analytics_test=1'},document:{querySelectorAll:()=>links.map(link=>Object.assign(link,{getAttribute:()=>link.href}))}});for(const l of links.slice(0,2)){const u=new URL(l.href,'https://balance.test');assert.equal(u.searchParams.get('utm_source'),'instagram');assert.equal(u.searchParams.get('ad_id'),'123');assert.equal(u.searchParams.get('private_email'),null);}assert.equal(new URL(links[0].href,'https://balance.test').hash,'#summer-support');assert.equal(new URL(links[1].href,'https://balance.test').searchParams.get('source'),'plant_based_challenge');assert.equal(links[2].href,'https://external.test/book');assert.equal(links[3].href,'https://balance.test/account');});
