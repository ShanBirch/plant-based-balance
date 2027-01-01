const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

assert.ok(!fs.existsSync(path.join(root, 'netlify/functions/weekly-wrapped-push.js')));
assert.ok(!fs.existsSync(path.join(root, 'netlify/modern-functions/weekly-wrapped-push.mts')));
assert.doesNotMatch(read('netlify.toml'), /weekly-wrapped-push/);
for (const file of ['dashboard.html', 'js/dashboard/dashboard-script-3-1_get_user_data.js']) {
    assert.doesNotMatch(read(file), /(?:weekly|month(?:ly)?)[,\s_-]*wrapped/i, file);
}
assert.doesNotMatch(read('offline-shell.js'), /monthly-wrapped-layout/);
assert.match(read('dashboard.html'), /id="weekly-goals-card"/);
assert.match(read('admin-dashboard.html'), /weeklyWrapped\.openReel/);
