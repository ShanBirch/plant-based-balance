const test=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs');
const read=f=>fs.readFileSync(f,'utf8');

test('one page offers the existing call flow and the in-person PT calendar',()=>{
 const h=read('tweed-south.html'), js=read('tweed-south-availability.js');
 assert.match(h,/<strong>Recurring sessions<\/strong>/); assert.match(h,/60 min \+ 15 min check-in/); assert.match(h,/Book extras only/); assert.match(h,/Extras A\$90 each/);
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
   ['/bio','Home'], ['/coaching','Coaching'], ['/founders','Balance Learn'], ['/clients','Results'],
   ['/journey',"Shannon's Story"], ['/','Balance App'], ['/book-now','Book now'], ['/account.html','My Account']
  ]);
  assert.match(read(file),/site-navigation\.js\?v=20261218-unified-menu/);
 }
});

test('face-to-face links to the intro deal and regular session chooser',()=>{
 const h=read('coaching.html'), panel=h.match(/<article id="face-to-face"[\s\S]*?<\/article>/)[0];
 assert.match(panel,/href="\/book-now#intro"/); assert.match(panel,/href="\/book-now#face-to-face"/); assert.match(panel,/\$75/); assert.match(panel,/\$125/); assert.match(panel,/\$90/); assert.match(panel,/15-minute accountability check-in/);
 assert.match(h,/Zoom coaching[\s\S]*?\$125/); assert.match(h,/Online coaching[\s\S]*?\$75/); assert.match(h,/href="\/book\?source=zoom_pt&amp;offer=zoom"/);
});

test('booking home offers training formats, a general call and the two-visit intro',()=>{
 const h=read('tweed-south.html');
 const menu=h.match(/<section class="booking-start"[^]*?<\/section>/)[0];
 for (const route of ['call','face-to-face','intro']) assert.ok(menu.includes('href="#'+route+'"'));
 assert.match(menu,/href="\/book\?source=zoom_pt&amp;offer=zoom"/);
 assert.match(menu,/href="\/online-coaching\.html"[^>]*><strong>Sign up for online coaching/);
 const faceToFace=h.match(/<section class="booking-start" id="face-to-face"[^]*?<\/section>/)[0];
 for (const route of ['sessions','recurring']) assert.ok(faceToFace.includes('href="#'+route+'"'));
 assert.match(menu,/New client coaching special · A\$75/);
 assert.match(menu,/Book two 45-minute sessions/);
});

test('one calendar supports up to five visits and separate weekly and booking quantities',()=>{
 const h=read('tweed-south.html'), js=read('tweed-south-availability.js');
 assert.equal((h.match(/id="tweed-calendar"/g)||[]).length,1);
 assert.match(h,/id="tweed-weekly-quantity"/);
 assert.match(h,/id="tweed-quantity"/);
 assert.match(h,/id="tweed-progress"/);
 assert.match(h,/class="booking-date-list shared-booking-dates" id="booking-date-list"/);
 assert.match(h,/class="booking-slots shared-booking-times" id="booking-slots"/);
 assert.match(h,/id="tweed-payment-next"[^>]*aria-controls="tweed-review"[^>]*>Continue to payment/);
 assert.match(h,/id="tweed-weekly-policy"[\s\S]+?carry unused paid sessions forward[\s\S]+?one month’s notice to cancel/);
 assert.match(js,/Request weekly coaching by email/);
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

test('booking page ends after the booking choices',()=>{
 const page=read('tweed-south.html');
 assert.doesNotMatch(page, /Meet Shannon|<footer/);
 assert.match(page, /<\/section><\/section>\s*<\/main>/);
});
