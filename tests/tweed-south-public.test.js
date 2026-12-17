const test=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs');
const read=f=>fs.readFileSync(f,'utf8');

test('one page offers the existing call flow and two separate PT selections',()=>{
 const h=read('tweed-south.html'), js=read('tweed-south-availability.js');
 assert.match(h,/A\$75 total/); assert.match(h,/Two 45-minute/); assert.match(h,/60 minutes · A\$125/); assert.match(h,/45 minutes · A\$90 per session/); assert.doesNotMatch(h,/Weekdays from 4 January 2027/);
 assert.match(h,/<details[^>]+id="call"[\s\S]+?id="booking-form"/);
 assert.match(h,/<details[^>]+id="sessions"[\s\S]+?id="tweed-booking" hidden/);
 assert.match(h,/<select id="tweed-first"/); assert.match(h,/<select id="tweed-second"/);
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
 for(const file of ['balance.html','bio.html','book.html','coaching.html','tweed-south.html']){
  const nav=read(file).match(/<nav aria-label="Main navigation">([\s\S]*?)<\/nav>/)[1];
  assert.equal((nav.match(/href="\/book-now"[^>]*>Book now/g)||[]).length,1);
  assert.doesNotMatch(nav,/Book a call|Book a session/i);
  assert.match(read(file),/site-navigation\.js\?v=20261217-book-now/);
 }
});

test('face-to-face links to the session choice, leaving online prices and call links unchanged',()=>{
 const h=read('coaching.html'), panel=h.match(/<article id="face-to-face"[\s\S]*?<\/article>/)[0];
 assert.match(panel,/href="\/book-now#sessions"/); assert.match(panel,/\$75/); assert.match(panel,/\$125/); assert.match(panel,/\$90/); assert.match(panel,/weekly accountability/);
 assert.match(h,/Zoom coaching[\s\S]*?\$125/); assert.match(h,/Online coaching[\s\S]*?\$75/); assert.match(h,/href="\/book\?offer=zoom"/);
});

test('expanded booking cards keep all content inside the same padded panel',()=>{
 const h=read('tweed-south.html');
 assert.equal((h.match(/class="choice-body"/g)||[]).length,2);
 assert.match(h,/\.choice-body\{padding:1\.1rem var\(--choice-padding\) var\(--choice-padding\)/);
 assert.match(h,/<div class="choice-body">[\s\S]+?<div class="tweed-offer-panel">[\s\S]+?id="tweed-booking"[\s\S]+?<\/form>[\s\S]+?Ask about sessions<\/a><\/div><\/details>/);
});

test('clients can select one or two visits, tap date buttons and clearly request a weekly spot',()=>{
 const h=read('tweed-south.html'), js=read('tweed-south-availability.js');
 assert.match(h,/id="tweed-count"/);
 assert.match(h,/First full session \+ one follow-up . A\$215 total/);
 assert.match(h,/id="tweed-frequency"/);
 assert.match(h,/id="tweed-first-calendar"/);
 assert.match(h,/id="tweed-second-calendar"/);
 assert.match(js,/aria-pressed/);
 assert.match(js,/No subscription starts from this request/);
 assert.match(h,/id="tweed-weekly-policy"[\s\S]+?one month’s notice to cancel/);
 assert.match(js,/tweed-weekly-policy"\)\.hidden = !weekly\(\)/);
 assert.match(js,/checkoutEnabled === true && !weekly\(\)/);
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
 assert.match(page, /<\/details><\/section>\s*<\/main>/);
});
