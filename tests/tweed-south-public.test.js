const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs'); const read=f=>fs.readFileSync(f,'utf8');
test('homepage and coaching keep call and session links separate',()=>{for(const file of ['balance.html','coaching.html']){const h=read(file);assert.match(h,/href="\/book"[^>]*>Book a call/);assert.match(h,/href="\/tweed-south"[^>]*>Book a session/);assert.doesNotMatch(h,/tweed-south\?option=/)}});
test('Tweed page shows live enquiry only until session times are available',()=>{const h=read('tweed-south.html');assert.match(h,/A\$75 total/);assert.match(h,/Two 45-minute/);assert.match(h,/4 January 2027/);assert.match(h,/Online session bookings aren.t open yet/);assert.match(h,/href="\/book"/);assert.match(h,/href="mailto:shannon@balanceneurosciencefitness\.com/);assert.doesNotMatch(h,/choose an example|preview.js|<form|stripe|#123e31/i)});
test('Tweed clean route precedes the login fallback',()=>{const n=read('netlify.toml');assert.match(n,/from = "\/tweed-south"\s+to = "\/tweed-south.html"\s+status = 200/);assert.ok(n.indexOf('from = "/tweed-south"')<n.indexOf('from = "/*"'))});

test('loads read-only availability and renders times in Tweed local time',()=>{
 const h=read('tweed-south.html'), js=read('tweed-south-availability.js');
 assert.match(h,/id="tweed-times-status" role="status"/);
 assert.match(h,/tweed-south-availability.js" defer/);
 assert.match(js,/Australia\/Sydney/);
 assert.match(js,/\/api\/booking\?source=tweed_south_pt/);
 assert.match(js,/Live times are unavailable right now/);
 assert.doesNotMatch(js,/innerHTML|POST|stripe/i);
});
