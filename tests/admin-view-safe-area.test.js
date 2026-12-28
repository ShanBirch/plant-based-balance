const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'css/dashboard/dashboard-style-1.css'), 'utf8');
const dashboard = fs.readFileSync(path.join(root, 'dashboard.html'), 'utf8');

test('mobile admin client banner clears both nonzero and zero-reported safe areas', () => {
  assert.match(css, /@media \(max-width: 760px\), \(max-width: 1024px\) and \(max-height: 500px\)[\s\S]*#admin-view-banner[\s\S]*max\(42px, env\(safe-area-inset-top, 0px\)\)/);
  assert.match(css, /#admin-view-banner[\s\S]*padding-bottom: max\(10px, env\(safe-area-inset-bottom, 0px\)\)/);
  assert.match(dashboard, /dashboard-style-1\.css\?v=(?:9[1-9]|[1-9]\d{2,})[-\w]*/);
});

test('both previews provide a visible return without closing the browser or changing auth', () => {
  const startup = fs.readFileSync(path.join(root,'js/dashboard/dashboard-script-3-1_get_user_data.js'),'utf8');
  const host = fs.readFileSync(path.join(root,'js/dashboard/coach-workouts.js'),'utf8');
  const styles = fs.readFileSync(path.join(root,'css/dashboard/coach-workouts.css'),'utf8');
  assert.match(startup,/Back to my account[\s\S]*location.replace\('\/dashboard.html'\)/);
  assert.match(host,/Back to my account[\s\S]*reset\(\);[\s\S]*switchAppTab\('dashboard'/);
  assert.match(styles,/#admin-view-banner button[\s\S]*-webkit-text-fill-color:#241804!important/);
  assert.match(host,/view_as=[\s\S]*&qa=1/);
  assert.match(host,/setAttribute\('sandbox','allow-scripts'\)/);
  assert.doesNotMatch(host,/allow-same-origin|signOut|template.innerHTML/);
});

test('expired starter offers explicit account selection', () => {
  assert.match(fs.readFileSync(path.join(root,'free-starter.html'),'utf8'),/login.html\?switch_account=1&redirect=%2Fdashboard.html/);
});

test('Settings opens the existing All Users directory only after the server verifies admin membership', () => {
  const admin = fs.readFileSync(path.join(root,'admin-dashboard.html'),'utf8');
  const host = fs.readFileSync(path.join(root,'js/dashboard/coach-workouts.js'),'utf8');
  assert.match(dashboard, /id="coach-choose"[\s\S]{0,500}<strong>Users<\/strong>/);
  assert.match(host, /isBalanceAdminEmail[\s\S]*admin-dashboard\.html\?tab=users&from=settings/);
  assert.match(admin, /from\('admin_users'\)[\s\S]*data\?\.user_id !== user.id[\s\S]*showSection\('users'/);
  assert.match(admin, /dbHelpers.admin.getAllUsers\(\),loggerReady[\s\S]*renderUserDirectory\(\)/);
  assert.match(host, /clients.find\(c => c.id === user.id\)[\s\S]*if \(match\) return openClient\(match\)[\s\S]*view_as=/);
});

test('direct view-as keeps drafts isolated and refuses account mutations while allowing session refresh',async () => {
  const vm = require('node:vm');
  const source = fs.readFileSync(path.join(root,'js/dashboard/script_part_1.js'),'utf8');
  const own = new Map([['myCurrentWorkout','coach draft']]);
  const history = {replaceState(){}};
  const window = {location:{search:'?view_as=fixture',href:'https://fixture.test/dashboard.html'},addEventListener(){},
    localStorage:{getItem:k=>own.get(k)},fetch:async()=>new Response('ok')};
  vm.runInNewContext(source,{window,history,location:window.location,URLSearchParams,URL,Response,
    get localStorage(){return window.localStorage;}});
  assert.equal(window.localStorage.getItem('myCurrentWorkout'),null);
  window.localStorage.setItem('myCurrentWorkout','client draft');
  assert.equal(own.get('myCurrentWorkout'),'coach draft');
  window.isAdminViewing = true;
  assert.equal((await window.fetch('/rest/v1/workouts',{method:'POST'})).status,403);
  assert.equal((await window.fetch('/auth/v1/token',{method:'POST'})).status,200);
});
