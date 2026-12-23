const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { createHash, webcrypto } = require('node:crypto');
const path = require('node:path');
const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
const origin = 'https://plantbased-balance.org';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

function worker(previous = new Map()) {
  const handlers = {}, calls = [], entries = new Map();
  const key = req => req.href || req.url;
  const cache = {
    async match(req) { return entries.get(key(req))?.clone(); },
    async put(req, response) { entries.set(key(req), response); }
  };
  let active = false, body = 'original';
  const self = {
    location: { origin, href: origin + '/sw.js' },
    PBB_OFFLINE_ASSETS: ['./app.js', './app.js?v=1', './sheet.css?v=2', './dashboard.html'],
    PBB_SHELL_HASHES: { './app.js': digest(body), './sheet.css': digest(body) },
    PBB_SHELL_VERSION: 'current',
    clients: { matchAll: async () => [] },
    skipWaiting() { active = true; },
    addEventListener(name, fn) { (handlers[name] ||= []).push(fn); }
  };
  vm.runInNewContext(source, {
    self, URL, crypto: webcrypto, importScripts() {}, AbortController, setTimeout, clearTimeout,
    fetch: async (request, options) => {
      calls.push({ url: key(request), options });
      if (!body) throw Error('offline');
      return new Response(body);
    },
    caches: { open: async () => cache, match: async req => previous.get(key(req))?.clone() }
  });
  return {
    calls, entries, get active() { return active; }, respond(value) { body = value; },
    install() {
      let pending;
      handlers.install[0]({ waitUntil(p) { pending = p; } });
      return pending;
    },
    identify(version, id = 'member') {
      handlers.message.forEach(fn => fn({ source: { id }, data: { type: 'BALANCE_SHELL', version } }));
    },
    async request(url, clientId = 'member', options = {}) {
      let pending;
      const writes = [];
      handlers.fetch[0]({ clientId, request: new Request(origin + url, options),
        respondWith(p) { pending = p; }, waitUntil(p) { writes.push(p); } });
      const response = await pending;
      await Promise.all(writes);
      return response?.text();
    }
  };
}

test('unknown scripts and styles revalidate while permitting unchanged HTTP cache bytes', async () => {
  for (const url of ['/js/dashboard/pbb-startup-shell.js?v=2-parallel-home', '/css/dashboard/dashboard-style-1.css?v=85']) {
    const w = worker();
    assert.equal(await w.request(url), 'original');
    assert.equal(w.calls[0].options.cache, 'no-cache');
    assert.equal(w.entries.size, 1);
  }
});
test('HTML still bypasses cache and offline fallback remains available', async () => {
  const w = worker();
  w.identify('current');
  await w.request('/dashboard.html');
  assert.equal(w.calls[0].options.cache, 'no-store');
  await w.install();
  w.respond(null);
  assert.equal(await w.request('/app.js?v=1', 'unidentified'), 'original');
  await assert.rejects(w.request('/app.js?v=2'), /offline/);
});

test('install fetches duplicate URLs once and reuses verified bytes across releases', async () => {
  const w = worker();
  await w.install();
  assert.equal(w.active, true);
  assert.deepEqual(w.calls.map(c => new URL(c.url).pathname), ['/app.js', '/sheet.css', '/dashboard.html']);
  const next = worker(w.entries);
  await next.install();
  assert.deepEqual(next.calls.map(c => new URL(c.url).pathname), ['/dashboard.html']);
  const racing = worker();
  racing.respond('other deployment');
  await assert.rejects(racing.install(), /changed during install/);
  assert.equal(racing.active, false);
  assert.equal(racing.entries.size, 0);
});

test('only a matching client and exact manifest URL can skip revalidation', async () => {
  const w = worker();
  await w.install();
  w.calls.length = 0;
  w.identify('current');
  w.respond('new deployment');
  for (const url of ['/app.js', '/app.js?v=1', '/sheet.css?v=2']) {
    assert.equal(await w.request(url), 'original');
  }
  assert.equal(w.calls.length, 0);
  assert.equal(await w.request('/app.js?v=1', 'other'), 'new deployment');
  assert.equal(await w.request('/app.js?v=1&retry=1'), 'new deployment');
  assert.equal(await w.request('/sheet.css?v=2', 'member', { cache: 'reload' }), 'new deployment');
  assert.equal(await w.request('/app.js?v=1'), 'original');
  w.identify('different');
  assert.equal(await w.request('/app.js?v=1'), 'new deployment');
  assert.equal(w.calls.length, 4);
});

test('production build matches the page to the exact static file set without rewriting loader URLs', () => {
  const script = fs.readFileSync(path.join(root, 'scripts/build-offline-shell.cjs'), 'utf8');
  function build(changed = false) {
    const writes = new Map();
    const virtualFs = { ...fs, writeFileSync: (file, value) => writes.set(file, value),
      readFileSync(file, mode) {
        if (writes.has(file)) return writes.get(file);
        if (changed && file === path.join(root, 'lib/auth-guard.js') && !mode) return Buffer.from('new');
        return fs.readFileSync(file, mode);
      }
    };
    vm.runInNewContext(script, {
      __dirname: path.join(root, 'scripts'), process: { argv: [], env: { COMMIT_REF: '1'.repeat(40) } },
      require: name => name === 'node:fs' ? virtualFs : require(name), console: { log() {} }
    });
    const self = {};
    vm.runInNewContext(writes.get(path.join(root, 'offline-shell.js')), { self });
    const html = writes.get(path.join(root, 'dashboard.html'));
    assert.ok(html.includes('<meta name="balance-shell" content="' + self.PBB_SHELL_VERSION + '"/>'));
    assert.ok(html.includes("type: 'BALANCE_SHELL'"));
    const hints = JSON.parse(html.match(/const sources = (\["lib\/vegan-meal-safety[^\n]+\]);/)[1]);
    assert.ok(hints.some(src => src.includes('dashboard-script-5-initialize_stripe')));
    assert.ok(hints.every(src => self.PBB_OFFLINE_ASSETS.includes('./' + src)));
    assert.match(html, /!window\._pbbIsIOSSafari && !navigator\.connection\?\.saveData/);
    assert.ok(self.PBB_OFFLINE_ASSETS.includes('./assets/balance-launch.png'));
    assert.doesNotMatch(html, /rel="preload"[^>]*\.glb/);
    assert.match(html, /loading="lazy"[^>]*Shannon\.png/);
    assert.match(html, /window\._fitgotchiCachedModel = cachedModel/);
    for (const url of self.PBB_OFFLINE_ASSETS) {
      if (url.startsWith('./') && /\.(js|css)(\?|$)/.test(url)) {
        assert.match(self.PBB_SHELL_HASHES[url.split('?')[0]], /^[a-f0-9]{64}$/);
      }
    }
    return self;
  }
  const initial = build();
  const changed = build(true);
  assert.notEqual(initial.PBB_SHELL_VERSION, changed.PBB_SHELL_VERSION);
  assert.equal(changed.PBB_SHELL_HASHES['./lib/auth-guard.js'], digest('new'));
  assert.deepEqual(initial.PBB_OFFLINE_ASSETS.slice().join(), changed.PBB_OFFLINE_ASSETS.slice().join());
});
