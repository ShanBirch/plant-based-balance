const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const read = name => fs.readFileSync(require('node:path').join(__dirname,'..',name),'utf8');

test('public Level Up is discoverable and checks coaching eligibility before download', () => {
  assert.match(read('balance.html'), /href="\/level-up"/);
  assert.match(read('netlify.toml'), /from = "\/level-up"\s+to = "\/level-up.html"\s+status = 200/);
  const page = read('level-up.html');
  for (const phrase of ['18 Jan – 7 Feb 2027','Brisbane time','Limited spots available.','Home → Level Up Challenge → Join',
    'Apple Health','Health Connect','Fitbit','Oura','10,000 steps','leaderboard','/download-balance.html']) {
    assert.ok(page.includes(phrase), phrase);
  }
  assert.match(page, /A\$60 AUD once/);
  assert.match(page, /id="download" hidden/);
  assert.match(page, /Current paying Balance clients join at no extra cost/);
  assert.doesNotMatch(page, /\bfree (entry|to join)|join for free|snap-fitness-logo/i);
  assert.doesNotMatch(page, /prize|reward|win four|four free one-on-one/i);
  for (const file of ['dashboard.html', 'xp-guide.html', 'js/dashboard/dashboard-script-6-ai_coach_draft_mode_logic_auth.js']) {
    const source = read(file);
    assert.doesNotMatch(source, /january-prize|January 2027 prize|win four|four PT sessions|four free one-on-one|No prize has been awarded/i);
    if (file.endsWith('.html')) assert.match(source, /January 2027 standings.*active days.*share the rank/);
  }
  assert.doesNotMatch(page, /Social activity is capped|If XP is tied|most active days wins/i);
});

test('launch film is on demand with captions and no public headcount', () => {
  const page = read('level-up.html');
  const promo = read('balance.html').match(/<a href="\/level-up"[^>]*>[^<]+<\/a>/)[0];
  const video = page.match(/<video [^>]*>/)[0];
  assert.match(video, /controls playsinline preload="none"/);
  assert.doesNotMatch(video, /autoplay/);
  assert.match(page, /kind="captions"/);
  assert.ok(page.indexOf('leaderboard') < page.indexOf('Coaching is included.'));
  for (const ext of ['mp4','jpg','vtt']) {
    const asset = 'photos/level-up-2027.' + ext;
    assert.ok(page.includes(asset) && fs.statSync(require('node:path').join(__dirname, '..', asset)).size > 0);
  }
  assert.doesNotMatch(page + promo + read('photos/level-up-2027.vtt'), /fifty|\b50\s+(?:people|places|spots|participants)|\d+\s+joined|capacity|sign up now/i);
  const captions = read('photos/level-up-2027.vtt');
  assert.match(captions, /Limited spots available\.[\s\S]*Join now\.\s*$/);
  assert.equal((captions.match(/-->/g)||[]).length,19);
});
