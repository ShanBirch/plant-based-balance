const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const html=fs.readFileSync('book.html','utf8'),js=fs.readFileSync('booking.js','utf8');
test('booking terms appear once before a time is selected',()=>{
 const intro=html.match(/<section class="booking-intro[^]*?<\/section>/)[0];
 assert.ok(intro.includes('booking-intro-copy'));assert.equal(html.match(/id="booking-intro-copy"/g).length,1);assert.ok(!html.includes('booking-trust-row'));
 assert.ok(!intro.includes('Google Meet'));assert.ok(html.includes('booking-timezone-note'));
});
test('Google Meet remains in the form and PT terms are visible before selection',()=>{
 const form=html.match(/<form id="booking-form"[^]*?<\/form>/)[0];
 assert.ok(!form.includes('booking-intro-copy'));assert.match(js,/65-minute appointment.*20-minute accountability check-in then 45 minutes of PT.*A\$224 initially.*A\$1,599 total/);assert.ok(form.includes('Google Meet'));
 assert.ok(!js.includes("byId('booking-length-note')."));
});
