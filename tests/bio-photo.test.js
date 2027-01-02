const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync('bio.html','utf8');
test('bio puts the three coaching formats before Learn and keeps the public links reachable',()=>{
 const links = [...html.matchAll(/class="bio-offer" href="([^"]+)"/g)].map(match=>match[1]);
 assert.deepEqual(links,['/coaching#zoom','/coaching#online','/coaching#face-to-face']);
 assert.ok(html.indexOf('class="bio-links"')<html.indexOf('class="learn-row"'));
 for(const href of ['/founders','/','/journey','/clients','/book-now'])assert.ok(html.includes('href="'+href+'"'));
 assert.match(html,/<dialog id="balance-menu"/);
 assert.match(html,/viewport-fit=cover/);
 assert.match(html,/A ten-week course on habit and lifestyle change, focusing on neuroscience\./);
 assert.doesNotMatch(html,/free challenge|four-week|six-week lifestyle course/i);
});
test('first-touch attribution and measured link navigation work without intercepting links',()=>{
 const store=new Map([['balance_first_touch','{"utm_source":"original"}']]);let clicked;const events=[];
 const link={href:'https://example.com/founders',dataset:{bioLink:'learn'},addEventListener:(e,f)=>clicked=f};

 const scope={URL,URLSearchParams,location:{hostname:'example.com',search:'?utm_source=instagram&fbclid=test-click'},localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)},document:{querySelectorAll:()=>[link]},window:{addEventListener(){},BalanceOnboardingFunnel:{track:(...args)=>events.push(args)}}};
 vm.runInNewContext(fs.readFileSync('bio-photo.js','utf8'),scope);
 assert.equal(new URL(link.href).searchParams.get('fbclid'),'test-click');
 assert.equal(JSON.parse(store.get('balance_first_touch')).utm_source,'original');
 clicked();assert.equal(events[1][1],'bio_learn');assert.equal(events[1][3].mode,'bio_photo_v1');
 assert.ok(!html.includes('bio-theme'));
 assert.ok(!store.has('userThemePreference'));
});
