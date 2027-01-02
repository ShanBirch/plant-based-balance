const test=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs');
const read=f=>fs.readFileSync(f,'utf8');

test('one page offers the existing call flow and the in-person PT calendar',()=>{
 const h=read('tweed-south.html'), js=read('tweed-south-availability.js');
 assert.match(h,/<strong>Weekly personal training<\/strong>/); for (const source of [h,js]) assert.match(source,/one 65-minute session each week.*20-minute accountability check-in then 45 minutes of PT/);
 assert.match(h,/45 min PT \+ separate 20 min check-in/); assert.match(h,/Book extras only/); assert.match(h,/Extras A\$90 each/);
 assert.match(h,/snap-fitness-logo\.svg/); assert.match(h,/A\$125/); assert.match(h,/A\$90/); assert.match(h,/A\$75/);
 assert.match(h,/<section[^>]+id="call"[\s\S]+?id="booking-form"/);
 assert.match(h,/<section[^>]+id="sessions"[\s\S]+?id="tweed-booking" hidden/);
 assert.match(h,/id="tweed-dates" class="booking-date-list shared-booking-dates"/); assert.match(h,/id="tweed-slots" class="booking-slots shared-booking-times"/);
 assert.match(h,/href="mailto:shannon@balanceneurosciencefitness\.com/);
 assert.doesNotMatch(h,/choose an example|preview.js|#123e31/i);
 assert.match(js,/\/api\/booking\?source=tweed_south_pt&offer=/); assert.match(js,/checkoutEnabled/); assert.match(js,/Australia\/Sydney/);
 assert.match(js,/https:\/\/checkout\.stripe\.com/); assert.doesNotMatch(js,/innerHTML/);
});

test('both clean routes precede the login fallback',()=>{
 const n=read('netlify.toml');
 for(const path of ['book-now','tweed-south']) {
  assert.match(n,new RegExp('from = "/'+path+'"\\s+to = "/tweed-south.html"\\s+status = 200'));
  assert.ok(n.indexOf('from = "/'+path+'"') < n.indexOf('from = "/*"'));
 }
});

test('marketing menu has one booking destination',()=>{
 for(const file of ['balance.html','bio.html','book.html','coaching.html','tweed-south.html','account.html','clients.html','fitness-coaching.html','journey.html','plant-based-challenge.html','plant-based-fitness.html']){
  const nav=read(file).match(/<nav aria-label="Main navigation">([\s\S]*?)<\/nav>/)[1];
  assert.equal((nav.match(/href="\/book-now"[^>]*>Book now/g)||[]).length,1);
  assert.doesNotMatch(nav,/Book a call|Book a session/i);
  assert.deepEqual([...nav.matchAll(/<a href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map(match => [match[1],match[2]]), [
   ['/bio','Home'], ['/level-up','Level Up Challenge'], ['/coaching','Coaching'], ['/founders','Balance Learn'], ['/clients','Results'],
   ['/journey',"Shannon's Story"], ['/','Balance App'], ['/book-now','Book now'], ['/account.html','My Account']
  ]);
  assert.match(read(file),/site-navigation\.js\?v=20261229-challenge/);
 }
});

test('package cards retain the intro, booking navigation and private account access without repeated policy text',()=>{
 const h=read('coaching.html'), panel=h.match(/<article data-format="face-to-face"[\s\S]*?<\/article>/)[0];
 assert.match(panel,/href="\/book-now#intro"/); assert.match(h,/href="\/book-now">Book now/);
 assert.doesNotMatch(h,/pt-policy|See regular session options|My signed agreements|Existing members keep|coaching continues weekly/i);
 assert.match(read('account.html'),/coaching-agreement.html\?copies=1">My signed agreements/);
 const {documentFor}=require('../netlify/functions/_lib/coaching-agreement');
 for(const tier of ['local','zoom','voice']){
  const clause=documentFor(tier,'glutes').clauses.find(([title])=>title==='Renewal and cancellation')[1];
  assert.match(clause,/continues weekly until cancelled/);
  assert.match(clause,tier==='local'?/30 days’ notice by email/:/no additional notice/);
 }
 assert.match(panel,/\$75/);
 const cards=read('public-coaching.js');
 assert.match(cards,/i === 1 \? 75 : 125/);
 assert.match(cards,/90 \* extra/);
 assert.match(cards,/20-minute accountability check-in followed by 45 minutes of PT/);
 assert.match(cards,/Face-to-face.*Online.*Zoom/);
 assert.equal((h.match(/href="\/book-now#call"/g)||[]).length,2);
});

test('booking home offers training formats, a general call and the two-visit intro',()=>{
 const h=read('tweed-south.html');
 const menu=h.match(/<section class="booking-start"[^]*?<\/section>/)[0];
 for (const route of ['call','face-to-face','intro']) assert.ok(menu.includes('href="#'+route+'"'));
 assert.equal(menu.split('href="#call"').length-1,1);
 assert.match(menu,/href="#call"><strong>Book a free consultation/);
 assert.doesNotMatch(menu,/Free Zoom fit call|Free intro call|source=zoom_pt/i);
 assert.ok(read('booking.js').includes("window.location.replace('/book-now?' + urlParams.toString() + '#call')"));
 for(const f of ['balance.html','online-coaching.html'])assert.match(read(f),/book-now#call"[^>]*>Book a free consultation/);
 assert.match(menu,/href="\/coaching#online"[^>]*><strong>Sign up for online coaching/);
 const faceToFace=h.match(/<section class="booking-start" id="face-to-face"[^]*?<\/section>/)[0];
 assert.match(faceToFace,/href="#sessions"/);
 assert.doesNotMatch(faceToFace,/href="#recurring"/);
 assert.equal(faceToFace.split('href="/coaching#face-to-face"').length-1,1);
 assert.match(read('tweed-south-availability.js'),/section === "recurring"[\s\S]*?new URL\('\/coaching#face-to-face'[\s\S]*?location.replace\(target.href\)/);
 assert.match(menu,/New client coaching special · A\$75/);
 assert.match(menu,/Book two 45-minute sessions/);
});

test('one calendar supports up to five visits and separate weekly and booking quantities',()=>{
 const h=read('tweed-south.html'), js=read('tweed-south-availability.js');
 assert.equal((h.match(/id="tweed-calendar"/g)||[]).length,1);
 assert.match(h,/id="tweed-weekly-quantity"/);
 assert.match(read('coaching.html'),/html:not\(\.packages-ready\) \.pt-sign/);
 const cards=read('public-coaching.js');
 assert.doesNotMatch(cards,/Choose a Learn option to continue|Twelve weeks of app lessons|note.textContent/);
 assert.match(cards,/No Learn upgrade/);
 assert.match(cards,/if \(learn\) url.searchParams.set\('learn', learnKeys\[learn\]\)/);
 assert.match(cards,/One 65-minute session with a 20-minute accountability check-in followed by 45 minutes of PT/);
 assert(cards.includes("incoming.get('times')"));
 assert(cards.indexOf("classList.add('packages-ready')")>cards.indexOf("incoming.get('times')"));
 assert.match(h,/id="tweed-quantity"/);
 assert.match(h,/id="tweed-progress"/);
 assert.match(h,/class="booking-date-list shared-booking-dates" id="booking-date-list"/);
 assert.match(h,/class="booking-slots shared-booking-times" id="booking-slots"/);
 assert.match(h,/id="tweed-payment-next"[^>]*aria-controls="tweed-review"[^>]*>Continue to payment/);
 assert.match(h,/id="tweed-weekly-policy"[\s\S]+?Unused replacement credit expires[\s\S]+?30 days’ notice to cancel/);
 assert.doesNotMatch(js,/Request weekly coaching by email/);
 assert.match(js,/weeklyLink\(\); location.assign/); assert.match(h,/href="\/coaching#zoom"/);
 assert.match(js,/aria-pressed/);
 assert.match(read('booking.js'),/slots.querySelectorAll\('\.booking-slot'\)/);
});

test('booking track shrinks below its dates and the redundant PT copy is removed',()=>{
 const h=read('tweed-south.html'), js=read('tweed-south-availability.js');
 assert.match(h,/\.cards\{grid-template-columns:minmax\(0,1fr\)\}/);
 assert.match(h,/\.inline-call \.booking-date-list\{display:grid;grid-template-columns:repeat\(auto-fit/);
 assert.doesNotMatch(h,/Weekdays from 4 January 2027|Times are shown in NSW local time/);
 assert.doesNotMatch(js,/Times are shown in NSW local time/);
});

test('review summarises the selected package without a second set of upsells',()=>{
 const page=read('coaching-agreement.html'),js=read('coaching-agreement.js');
 assert.doesNotMatch(page,/<select|id="add-learn"|id="learn-plans"/);
 assert.match(page,/id="package-summary"[\s\S]+Edit package[\s\S]+Book your sessions/);
 assert.match(js,/new URLSearchParams\(\{tier,style,\.\.\.withExtras\(doc\)\}\)/);
 assert.match(js,/next.extras!==doc.extras\|\|next.learn!==doc.learn/);
 assert.match(read('public-coaching.js'),/styles.indexOf\(incomingGoal\)/);
});
test('booking page ends after the booking choices',()=>{
 const page=read('tweed-south.html');
 assert.doesNotMatch(page, /Meet Shannon|<footer/);
 assert.match(page, /<\/section><\/section>\s*<\/main>/);
});

test('the intro link sends one allowlisted ref with the normal two-slot checkout', async () => {
 const vm = require('node:vm');
 const dates = ['2031-01-05T19:00:00.000Z', '2031-01-07T19:00:00.000Z'];
 for (const [query, expected] of [['?ref=snap_newsletter','snap_newsletter'], ['?ref=someone%40example.invalid',undefined], ['?ref=snap_newsletter&ref=snap_newsletter',undefined], ['',undefined]]) {
  const el = () => ({
   handlers: {}, children: [], dataset: {}, classList: {toggle(){}},
   addEventListener(key, fn){this.handlers[key]=fn;}, querySelector(){return this;}, querySelectorAll(){return [];},
   setAttribute(){}, append(){}, replaceChildren(...xs){this.children=xs;}, focus(){}, scrollIntoView(){}, reportValidity(){return true;}
  });
  const elements = new Map();
  const get = id => { if (!elements.has(id)) elements.set(id, el()); return elements.get(id); };
  const location = new URL('https://balance.example/book-now' + query + '#intro');
  let body, destination;
  vm.runInNewContext(read('tweed-south-availability.js'), {
   URL, URLSearchParams, AbortController, AbortSignal, location,
   document: {getElementById:get, createElement:el},
   window: {addEventListener(){}, location:{assign(url){destination=url;}}},
   FormData: class {get(field){return {name:'Test Person',email:'test@example.invalid',website:''}[field];}},
   fetch: async (path, init) => {
    if (path === '/api/booking?source=tweed_south_pt&offer=intro') return {ok:true,json:async()=>({
     calendarConnected:true, checkoutEnabled:true, slots:dates.map(start=>({start,end:start.replace('19:00','19:45')}))
    })};
    assert.equal(path, '/api/booking/tweed-checkout');
    body = JSON.parse(init.body);
    return {ok:true,status:201,json:async()=>({checkoutUrl:'https://checkout.stripe.com/c/pay/mock'})};
   }
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(get('tweed-price').textContent, 'A$75');
  const select = (id, el) => get(id).handlers.click({target:{closest:()=>el}});
  for (const day of get('tweed-dates').children) {
   select('tweed-dates', day);
   select('tweed-slots', get('tweed-slots').children[0]);
  }
  get('tweed-payment-next').handlers.click();
  await get('tweed-booking').handlers.submit({preventDefault(){}});
  assert.deepEqual(body.starts, dates);
  assert.equal(body.offer, 'intro');
  assert.equal(body.ref, expected);
  assert.equal(destination, 'https://checkout.stripe.com/c/pay/mock');
 }
});

test('headline prices include Learn exactly once and return to coaching after week twelve',()=>{
 const {documentFor}=require('../netlify/functions/_lib/coaching-agreement');
 for(const tier of ['local','zoom'])for(const [n,first,during,weekly,minimum] of [[0,314,215,125,2679],[1,404,305,215,3759]]){
  const doc=documentFor(tier,'glutes',n,'call');
  assert.deepEqual([doc.first,doc.during,doc.weekly,doc.minimum],[first,during,weekly,minimum]);
  assert.equal(doc.first+11*doc.during,doc.minimum);
 }
 assert.match(read('public-coaching.js'),/rate \+ 90 \* extra \+ \[0, 30, 0, 90\]\[learn\]/);
 assert.match(read('coaching-agreement.js'),/doc\.during\+'\/week'/);
});
