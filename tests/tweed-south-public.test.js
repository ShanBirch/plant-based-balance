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

test('marketing menu keeps both choices on bio, call and session routes', () => {
    for (const file of ['balance.html','bio.html','book.html','coaching.html','tweed-south.html']) {
        const menu=read(file).match(/<nav aria-label="Main navigation">([\s\S]*?)<\/nav>/);
        assert.ok(menu, file);
        assert.match(menu[1], /href="\/book"[^>]*>Book a call/i);
        assert.match(menu[1], /href="\/tweed-south"[^>]*>Book a session/);
        assert.match(read(file), /site-navigation\.js\?v=20261217-tweed/);
    }
});
test('face-to-face offer routes to Tweed South without changing Zoom or online prices', () => {
    const h=read('coaching.html');
    const panel=h.match(/<article id="face-to-face"[\s\S]*?<\/article>/)[0];
    assert.match(panel,/Snap Fitness Tweed South/);
    assert.match(panel,/href="\/tweed-south"/);
    assert.doesNotMatch(panel,/\$125|\$90|offer=face-to-face/);
    assert.match(h,/Zoom coaching[\s\S]*?\$125/);
    assert.match(h,/Online coaching[\s\S]*?\$75/);
});
