const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const studio = read('js/dashboard/pbb-private-share-studio.js');
const points = read('js/dashboard/dashboard-script-10-points_widget_functions.js');
const workoutRuntime = read('js/dashboard/dashboard-script-5-initialize_stripe_for_inapp_pu.js');
const meals = read('js/dashboard/dashboard-script-11-calorie_tracker_functions.js');
const stories = read('lib/stories.js');
const progressPhotos = read('js/dashboard/pbb-deferred-progressphoto.js');
const dashboard = read('dashboard.html');
const serviceWorker = read('sw.js');
const modernStudio = studio.slice(studio.indexOf('function ensureElement()'), studio.indexOf('function customizationLegacy()'));

test('photo share studio is available to every signed-in member', () => {
  assert.match(studio, /ROLLOUT_VERSION = 'all-members-v1'/);
  assert.match(studio, /return !!\(window\.currentUser && \(window\.currentUser\.id \|\| window\.currentUser\.email\)\)/);
  assert.doesNotMatch(studio, /PILOT_EMAIL|pilotEmail|accountEmail\(\)/);
  assert.doesNotMatch(studio, /shannonbirch@cocospersonaltraining\.com/);
});

test('studio is full-screen, safe-area aware, and interactive', () => {
  assert.match(studio, /position:fixed;inset:0/);
  assert.match(studio, /env\(safe-area-inset-top\)/);
  assert.match(studio, /env\(safe-area-inset-bottom\)/);
  assert.match(studio, /data-share-input/);
  assert.match(studio, /data-share-text-toggle/);
  assert.match(studio, /data-share-text-panel/);
  assert.match(studio, /data-caption-style="gold"/);
  assert.match(studio, /object-fit:cover/);
  assert.doesNotMatch(studio, /max-height:42dvh;overflow:auto;padding:12px 14px/);
  assert.match(studio, /data-share-toggle-pb/);
  assert.match(studio, /data-share-toggle-stats/);
  assert.match(studio, /data-share-cycle-layout/);
  assert.match(studio, /data-share-preset="gold"/);
  assert.match(studio, /data-share-preset="cream"/);
  assert.match(studio, /data-share-preset="minimal"/);
  assert.match(studio, /data-share-download/);
  assert.doesNotMatch(modernStudio, /data-share-native/);
  assert.doesNotMatch(modernStudio, />Next</);
  assert.match(modernStudio, /data-share-done>Done/);
  assert.match(modernStudio, /data-share-feed>Share to Feed/);
  assert.match(modernStudio, /data-share-instagram>Share to IG Story/);
  assert.match(studio, /Posting your workout to Feed\.\.\./);
  assert.match(studio, /Opening Instagram Story\.\.\./);
  assert.match(studio, /pbbShareStudioProgress/);
  assert.match(studio, /outputCachePromise/);
  assert.match(studio, /document\.getElementById\('pbb-private-share-studio-v3'\) \|\| document\.getElementById\('pbb-private-share-studio'\)/);
  assert.match(studio, /pointermove/);
  assert.match(studio, /choosePhoto/);
  assert.match(studio, /Take a photo/);
  assert.match(studio, /Choose from photos/);
  assert.match(studio, /data-theme=\"dark\"/);
  assert.match(studio, /data-theme=\"light\"/);
});

test('focused editor locks the photo while text and share-card layers remain editable', () => {
  assert.match(studio, /photoScale: 1/);
  assert.match(studio, /photoX: 0/);
  assert.match(studio, /photoY: 0/);
  assert.doesNotMatch(studio, /photoPointers|data-photo-scale|data-photo-reset|Move and resize photo/);
  assert.doesNotMatch(studio, /stage\.addEventListener\('wheel'/);
  assert.doesNotMatch(points, /editor && editor\.photoScale|editor && editor\.photoX|editor && editor\.photoY/);
  assert.match(studio, /data-share-workout-layer/);
  assert.match(studio, /overlayX/);
  assert.match(studio, /overlayY/);
  assert.match(studio, /overlayScale/);
  assert.doesNotMatch(modernStudio, /data-share-tool="text"/);
  assert.doesNotMatch(modernStudio, /data-share-tool="stickers"/);
  assert.doesNotMatch(modernStudio, /data-share-tool="workout"/);
  assert.match(studio, /data-text-size type="range" min="45" max="165"/);
  assert.match(studio, /captionSize: clamp\(active\.captionSize \|\| 1, \.45, 1\.65\)/);
  assert.match(studio, /data-share-cycle-layout/);
  assert.match(studio, /data-share-cycle-colour/);
  assert.doesNotMatch(studio, /data-share-tool="adjust"/);
  for (const layout of ['bold', 'scorecard', 'simple', 'full', 'stamp', 'split', 'compact', 'outline', 'receipt', 'editorial']) {
    assert.match(studio, new RegExp("id: '" + layout + "'"));
  }
  for (const colour of ['gold', 'cream', 'white', 'black', 'soft', 'gold-light']) {
    assert.match(studio, new RegExp("id: '" + colour + "'"));
  }
  assert.match(points, /function pbbShareDrawStudioPhoto/);
  assert.match(points, /function pbbShareWithStudioOverlayTransform/);
  assert.match(points, /function pbbShareDrawStudioWorkoutLayout/);
  assert.match(points, /function pbbShareStudioWorkoutPalette/);
  assert.match(points, /PBB_PRIVATE_WORKOUT_TEXT_STYLES = \['stamp', 'split', 'compact', 'outline', 'receipt', 'editorial'\]/);
  assert.match(points, /cardPayload\.studio_editor/);
});

test('activity exports move only the card and reuse the editor layout', () => {
  const activityRenderer = points.slice(
    points.indexOf('async function pbbShareDrawFullBleedActivityCard'),
    points.indexOf('async function pbbShareDrawFullBleedMealCard')
  );
  const activityDispatch = points.slice(
    points.indexOf("if (cardType === 'activity')"),
    points.indexOf("ctx.fillStyle = 'rgba(255,255,255,0.12)'")
  );
  assert.match(activityRenderer, /const studioEditor = cardPayload\.studio_editor/);
  assert.match(activityRenderer, /pbbShareWithStudioOverlayTransform[\s\S]*pbbShareDrawStudioWorkoutLayout/);
  assert.match(points, /const isActivity = cardPayload\.card_type === 'activity'/);
  assert.match(points, /isActivity \? 'ACTIVITY COMPLETE' : 'WORKOUT COMPLETE'/);
  assert.match(activityRenderer, /SHOW UP\. KEEP THE RECEIPTS\./);
  assert.match(points, /const widthRatio = textStyle === 'compact' \? 0\.86 : \(textStyle === 'stamp' \? 0\.62 : 0\.78\)/);
  assert.match(points, /const anchorY = canvasHeight \* 0\.68/);
  assert.match(points, /textStyle === 'outline' \? 11/);
  assert.match(points, /pbbShareDrawFittedStudioTitle/);
  ['bold', 'scorecard', 'simple', 'full', 'stamp', 'split', 'compact', 'outline', 'receipt', 'editorial'].forEach(style => {
    assert.match(studio, new RegExp("id: '" + style + "'"), style + ' must remain available in the editor');
    assert.match(points, new RegExp("(?:textStyle === '" + style + "'|" + style + ":)"), style + ' must have an export layout');
  });
  assert.match(points, /ctx\.measureText\(`\$\{fitted\}…`\)\.width > maxWidth/);
  assert.match(points, /minimumSize: 24, maxLines: 4/);
  assert.match(points, /gold: \{ accent: '#D8B25E',[^\n]+onPhoto: '#FFFFFF'/);
  assert.match(activityRenderer, /const editorPreview = studioEditor && Number\(studioEditor\.version\) >= 4/);
  assert.match(activityRenderer, /editorPreview \? 0\.42/);
  assert.doesNotMatch(activityDispatch, /pbbShareWithStudioOverlayTransform/);
});

test('share actions reuse the finished still and report their progress', () => {
  assert.match(studio, /var result = await fn\(\{/);
  assert.match(studio, /renderedDataUrl: output\.dataUrl/);
  assert.match(studio, /if \(result === false \|\| result === null\)/);
  assert.match(points, /onFeed: async \(studioShare\) => sharePendingPostWorkoutCompositeToFeed\(studioShare\)/);
  assert.match(points, /studioShare\?\.renderedDataUrl \|\| await renderBalanceShareCardImage/);
  assert.match(points, /preparedDataUrl: studioShare\?\.renderedDataUrl, animate: false/);
  assert.match(points, /const motionEligible = !preparedDataUrl && options\.animate !== false/);
});

test('studio connects to every requested photo-sharing surface', () => {
  assert.match(points, /context: 'workout'/);
  assert.match(points, /context: 'nutrition'/);
  assert.match(points, /context: 'activity'/);
  assert.match(meals, /context: 'meal'/);
  assert.match(stories, /context: 'feed'/);
  assert.match(stories, /rawPhoto: true/);
  assert.match(progressPhotos, /context: 'progress_photo'/);
});

test('custom text is burned into designed share images', () => {
  assert.match(points, /function pbbShareDrawStudioCaption/);
  assert.match(points, /custom\.captionSize/);
  assert.match(points, /custom\.captionFont/);
  assert.match(points, /custom\.captionColour/);
  assert.match(points, /custom\.captionAlign/);
  assert.ok((points.match(/pbbShareDrawStudioCaption\(ctx, width, height, cardType, options\)/g) || []).length >= 5);
  assert.match(studio, /cardPayload\.studio_hide_pb = state\.showPB === false/);
  assert.match(studio, /cardPayload\.studio_hide_stats = state\.showStats === false/);
  assert.match(points, /if \(cardPayload && cardPayload\.studio_hide_stats\) return \[\]/);
  assert.match(points, /if \(cardPayload\.studio_hide_pb\)/);
  assert.match(studio, /selectBalanceShareOverlayStyle/);
  assert.match(studio, /selectBalanceShareTextStyle/);
});

test('members receive the progress-first workout completed page', () => {
  assert.match(studio, /function renderWorkoutCompletePage/);
  assert.match(studio, /Workout saved/);
  assert.match(studio, /Today’s work/);
  assert.match(studio, /Share a photo/);
  assert.match(studio, /pbb-private-complete-active/);
  assert.match(studio, /bottomNav\.style\.display = 'none'/);
  assert.match(studio, /durationUnit/);
  assert.match(studio, /min-height:100dvh/);
  assert.match(studio, /display:flex;flex-direction:column/);
  assert.match(studio, /class="pwc-hero-mark"/);
  assert.match(studio, /Session complete/);
  assert.match(studio, /position:sticky;bottom:0/);
  assert.match(workoutRuntime, /BalancePrivateShareStudio\.renderWorkoutCompletePage/);
  assert.match(dashboard, /dashboard-script-5-initialize_stripe_for_inapp_pu\.js\?v=[^"\s]+/);
});

test('private reveal, tour, and cache-busted modules ship together', () => {
  assert.match(dashboard, /photo-share-studio-all-members-v1/);
  assert.match(dashboard, /BalancePrivateShareStudio\.isEnabled\(\)/);
  assert.match(dashboard, /pbb-private-share-studio\.js\?v=23-specific-meal-benefits/);
  assert.match(dashboard, /dashboard-script-10-points_widget_functions\.js\?v=[^"\s]+/);
  assert.match(dashboard, /dashboard-script-10-points_widget_functions\.js\?v=[^'\"]+/);
  assert.match(dashboard, /dashboard-script-11-calorie_tracker_functions\.js\?v=43-specific-meal-benefits/);
  assert.match(serviceWorker, /const CACHE_NAME = 'pbb-app-v[0-9]+-[^']+'/);
});


test('feed Done exports the edited file before closing and keeps failed exports retryable', async () => {
  const vm = require('node:vm');
  const action = studio.slice(studio.indexOf('  async function runAction('), studio.indexOf('  function bindElementLegacy('));
  const start = studio.indexOf("    el.querySelector('[data-share-done]').addEventListener('click', function () {", studio.indexOf('  function bindElement(el)'));
  const handler = studio.slice(start, studio.indexOf("    el.querySelector('[data-share-feed]')", start));
  let click, received, closed = 0, fail = false, resolveRender;
  const file = { name: 'edited.jpg', type: 'image/jpeg' };
  const state = { context: 'feed', rawPhoto: true, photoDataUrl: 'original', onDone: result => { received = result; } };
  const context = { active: state, el: { querySelector: () => ({ addEventListener: (_, fn) => { click = fn; } }) },
    window: { __balanceShareStudioCustomizations: { feed: {} }, dispatchEvent() {}, showToast() {} },
    CustomEvent: function() {}, console: { error() {} }, Promise,
    setActionBusy() {}, saveCustomization() {}, schedulePreparedOutput() {}, customization: () => ({}),
    currentRenderedFile: () => fail ? Promise.reject(new Error('decode failed')) : new Promise(resolve => { resolveRender = resolve; }),
    close: () => { closed++; context.active = null; } };
  vm.createContext(context); vm.runInContext(action + handler, context);
  click(); click();
  assert.equal(closed, 0);
  resolveRender({ dataUrl: 'edited', file });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(received.file, file);
  assert.equal(received.renderedDataUrl, 'edited');
  assert.equal(closed, 1);
  context.active = { ...state, busy: false }; fail = true; received = undefined;
  click(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(context.active.busy, false);
  assert.equal(closed, 1);
  assert.equal(received, undefined);
});
