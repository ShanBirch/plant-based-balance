const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const read = name => fs.readFileSync(require('node:path').join(__dirname,'..',name),'utf8');

test('public Level Up is discoverable and leads to the app without a checkout', () => {
  assert.match(read('balance.html'), /href="\/level-up"/);
  assert.match(read('netlify.toml'), /from = "\/level-up"\s+to = "\/level-up.html"\s+status = 200/);
  const page = read('level-up.html');
  for (const phrase of ['18 Jan – 7 Feb 2027','Brisbane time','50 places','Home → Level Up → Join',
    'Apple Health','Health Connect','Fitbit','Oura','10,000 steps','leaderboard','/download-balance.html']) {
    assert.ok(page.includes(phrase), phrase);
  }
  assert.doesNotMatch(page, /\bfree\b|checkout|stripe|snap-fitness-logo|\$\d/i);
});
