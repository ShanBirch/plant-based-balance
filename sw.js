importScripts('./offline-shell.js');
const CACHE_NAME = 'pbb-app-v610-recording-points' + (self.PBB_SHELL_VERSION ? '-' + self.PBB_SHELL_VERSION : '');
const MODEL_CACHE_NAME = 'pbb-models-v21'; // v21: force fresh versioned GLB keys on phone; v20: network-first model fetch
const WORKOUT_VIDEO_CACHE_NAME = 'pbb-workout-videos-v2';

// Only local, build-listed JS/CSS can skip revalidation. Keep exact public URLs
// (including their query strings) separate from the immutable copy. This stops
// another release, a retry URL or a network-first tab overwriting that copy.
const shellFiles = new Map();
const matchingClients = new Set();
for (const asset of self.PBB_OFFLINE_ASSETS) {
  const file = asset.split('?')[0];
  const hash = self.PBB_SHELL_HASHES && self.PBB_SHELL_HASHES[file];
  if (!hash) continue;
  const url = new URL(asset, self.location.href);
  const key = new URL('/.balance-shell' + url.pathname + '/' + hash, self.location.href);
  shellFiles.set(url.href, { key, hash });
}

async function verifiedShellFile(url, file) {
  // A new shell usually changes only a handful of files. The previous worker
  // wrote this private key only after checking the same content hash.
  const previous = await caches.match(file.key);
  if (previous) return previous;
  const response = await fetch(url, { cache: 'no-cache', priority: 'low' });
  if (response.status !== 200) throw new Error('Offline shell unavailable: ' + url.pathname);
  const bytes = await response.clone().arrayBuffer();
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const hex = Array.from(digest, value => value.toString(16).padStart(2, '0')).join('');
  if (hex !== file.hash) throw new Error('Offline shell changed during install: ' + url.pathname);
  return response;
}

// Onboarding models needed immediately on first login.
// Fetched ONE AT A TIME after install to avoid OOM crashes on mobile Safari.
// (Previously all 17 models were fetched in parallel which crashed WebKit.)
// Only pre-cache the starter model. Rare/story models (shanbot, arny, optimus,
// steve_irwin) are cached on-demand via the fetch handler when the user selects
// them. Pre-caching all 5 caused OOM crashes on iOS — the SW memory combined
// with page initialization exceeded WKWebView limits.
const ONBOARDING_MODELS = [
  'https://f005.backblazeb2.com/file/shannonsvideos/baby_full_animations.glb',
];

// Broadcast a status message to all clients so the on-screen debug panel can display it.
async function broadcast(payload) {
  try {
    const all = await self.clients.matchAll({ includeUncontrolled: true });
    all.forEach(c => c.postMessage({ type: 'SW_DEBUG', ts: Date.now(), ...payload }));
  } catch (_) {}
}

// Sequential model caching helper — fetches one model at a time to keep
// memory pressure low on mobile devices.
async function cacheModelsSequentially(cache, urls) {
  for (const url of urls) {
    const name = url.split('/').pop();
    try {
      const existing = await cache.match(url);
      if (existing) {
        await broadcast({ event: 'model_cached', model: name, source: 'already_cached' });
        continue;
      }
      await broadcast({ event: 'model_fetching', model: name });
      const t0 = Date.now();
      const resp = await fetch(url, { mode: 'cors' });
      if (resp.ok) {
        await cache.put(url, resp);
        await broadcast({ event: 'model_cached', model: name, source: 'network', ms: Date.now() - t0 });
      } else {
        await broadcast({ event: 'model_error', model: name, detail: 'HTTP ' + resp.status });
      }
    } catch (e) {
      await broadcast({ event: 'model_error', model: name, detail: e && e.message ? e.message : String(e) });
    }
  }
  await broadcast({ event: 'all_models_done' });
}

// Install - cache app shell, then pre-cache onboarding models sequentially.
self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE_NAME)
      .then(async cache => {
        // Download sequentially to avoid mobile memory spikes. If any shell
        // file fails, retain the previous working worker and its offline cache.
        const installed = new Set();
        for (const asset of self.PBB_OFFLINE_ASSETS) {
          const url = new URL(asset, self.location.href);
          const file = shellFiles.get(url.href);
          const key = file ? file.key : url;
          if (installed.has(key.href)) continue;
          const response = file ? await verifiedShellFile(url, file) : await fetch(url, { cache: 'reload', priority: 'low' });
          if (!response.ok) throw new Error('Offline shell unavailable: ' + asset);
          await cache.put(key, response);
          installed.add(key.href);
        }
        await self.skipWaiting();
      })
      .then(() => broadcast({ event: 'sw_installed', cache: CACHE_NAME }))
    // Onboarding models are cached after activate (see below) to avoid
    // blocking install and to keep memory usage low during SW startup.
  );
});

// Activate - clean old caches, take control.
// Model pre-caching is deferred — triggered by the page via postMessage('PRECACHE_MODELS')
// after init completes, to avoid OOM crashes on iOS Safari during page load.
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter(k => /^pbb-app-/.test(k) && k !== CACHE_NAME).map(k => caches.delete(k))
      ))
      .then(() => self.clients.claim())
      .then(() => broadcast({ event: 'sw_active' }))
  );
});

// Listen for page signal to start model pre-caching (sent after app init completes)
self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'BALANCE_SHELL' && e.source && e.source.id) {
    matchingClients.delete(e.source.id);
    if (self.PBB_SHELL_VERSION && e.data.version === self.PBB_SHELL_VERSION) {
      // Worker restarts and evictions safely fall back to network-first.
      if (matchingClients.size >= 32) matchingClients.delete(matchingClients.values().next().value);
      matchingClients.add(e.source.id);
    }
  }
  if (e.data && e.data.type === 'PRECACHE_MODELS') {
    caches.open(MODEL_CACHE_NAME)
      .then((cache) => cacheModelsSequentially(cache, ONBOARDING_MODELS));
  }
  if (e.data && e.data.type === 'CACHE_WORKOUT_VIDEOS') {
    e.waitUntil(broadcast({ event: 'workout_video_cache_skipped', reason: 'native_streaming' }));
  }
});

async function cacheWorkoutVideos(urls) {
  const uniqueUrls = [...new Set(urls)].filter(url => /^https?:\/\//.test(url || ''));
  if (uniqueUrls.length === 0) return;

  const cache = await caches.open(WORKOUT_VIDEO_CACHE_NAME);
  for (const url of uniqueUrls) {
    try {
      if (await cache.match(url)) continue;
      const response = await fetch(url, { mode: 'cors', cache: 'reload' });
      if (response && response.ok && response.status === 200) {
        await cache.put(url, response.clone());
        await broadcast({ event: 'workout_video_cached', url });
      }
    } catch (error) {
      await broadcast({ event: 'workout_video_error', url, detail: error && error.message ? error.message : String(error) });
    }
  }
}

function createRangeResponse(request, response) {
  const range = request.headers.get('range');
  if (!range) return response;

  return response.arrayBuffer().then(buffer => {
    const size = buffer.byteLength;
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match) return response;

    let start = match[1] ? parseInt(match[1], 10) : 0;
    let end = match[2] ? parseInt(match[2], 10) : size - 1;

    if (Number.isNaN(start) || start < 0) start = 0;
    if (Number.isNaN(end) || end >= size) end = size - 1;
    if (start > end || start >= size) {
      return new Response(null, {
        status: 416,
        headers: {
          'Content-Range': `bytes */${size}`
        }
      });
    }

    const chunk = buffer.slice(start, end + 1);
    const headers = new Headers(response.headers);
    headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
    headers.set('Accept-Ranges', 'bytes');
    headers.set('Content-Length', String(chunk.byteLength));
    headers.set('Content-Type', response.headers.get('Content-Type') || 'video/mp4');

    return new Response(chunk, {
      status: 206,
      statusText: 'Partial Content',
      headers
    });
  }).catch(() => response);
}

async function shellResponse(event, url, file) {
  const cache = await caches.open(CACHE_NAME);
  if (file && matchingClients.has(event.clientId) &&
      event.request.cache !== 'reload' && event.request.cache !== 'no-store') {
    const verified = await cache.match(file.key);
    if (verified) return verified;
  }
  const isDashboard = url.origin === self.location.origin && url.pathname === '/dashboard.html';
  const isLogin = url.origin === self.location.origin && url.pathname === '/login.html';
  // Don't make an online navigation wait for the fallback HTML to be read.
  async function fallback() {
    const cached = await cache.match(event.request, { ignoreSearch: isDashboard || isLogin });
    return cached || (file && await cache.match(file.key));
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const response = await fetch(event.request, { cache: url.pathname.endsWith('.html') ? 'no-store' : 'no-cache', signal: controller.signal });
    if (!response.ok) return (await fallback()) || response;
    if (response.ok && response.status === 200 && response.type !== 'opaque') {
      // Never save preview/admin impersonation HTML as the normal dashboard.
      if (!isDashboard || (!url.searchParams.has('view_as')&&!url.searchParams.has('onboarding_replay')&&!url.searchParams.has('onboarding_source'))) {
        event.waitUntil(cache.put(isDashboard ? new URL('/dashboard.html', url) : event.request, response.clone()).catch(() => {}));
      }
    }
    return response;
  } catch (error) {
    const cached = await fallback();
    if (cached) return cached;
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

// Cache only public app files, never API responses or non-GET requests.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.protocol !== 'https:' && url.protocol !== 'http:') return;
  if(url.searchParams.has('onboarding_replay')||url.searchParams.has('onboarding_source')||url.pathname==='/onboarding-replay.html'||url.pathname==='/onboarding-replay.js'||url.pathname.endsWith('/pbb-onboarding-replay-sandbox.js'))return;
  if (url.pathname.startsWith('/.netlify/') || url.hostname.endsWith('.supabase.co')) return;

  if (url.pathname.match(/\.(mp4|mov|webm)$/i)) {
    return;
  }

  // Admin is an operator surface, so never let a shortcut/PWA shell keep an old cached HTML theme.
  if (url.pathname.endsWith('/admin-dashboard.html') || url.pathname.endsWith('admin-dashboard.html')) {
    e.respondWith(
      fetch(e.request, { cache: 'no-store' })
    );
    return;
  }

  // Network first for HTML, CDN files and unknown releases.
  const publicFile = url.origin === self.location.origin && /\.(html|js|css)$/.test(url.pathname);
  const cdnScript = ['cdn.jsdelivr.net', 'unpkg.com', 'fonts.googleapis.com', 'fonts.gstatic.com'].includes(url.hostname) &&
    ['script', 'style', 'font'].includes(e.request.destination);
  if (publicFile || cdnScript) {
    e.respondWith(shellResponse(e, url, shellFiles.get(url.href)));
    return;
  }

  // Network first for 3D model files (.glb/.gltf).
  //
  // The home character can look correct immediately after a cache clear, then
  // reopen blotchy/black when model-viewer reads the GLB from Cache Storage on
  // the next app start. Always try a fresh network response first and only use
  // the model cache as an offline fallback. Never store range/partial model
  // responses; a cached partial GLB is poison for later full-model loads.
  if (url.pathname.endsWith('.glb') || url.pathname.endsWith('.gltf')) {
    if (e.request.headers.has('range')) {
      e.respondWith(fetch(e.request));
      return;
    }
    e.respondWith(
      caches.open(MODEL_CACHE_NAME).then(cache => {
        const networkRequest = new Request(e.request, { cache: 'reload' });
        return fetch(networkRequest).then(response => {
            if (response.ok) {
              cache.put(e.request, response.clone());
            }
            return response;
          })
          .catch(() => cache.match(e.request));
      })
    );
    return;
  }

  // Cache first for everything else (images, icons)
  if (url.origin === self.location.origin && /\.(png|jpe?g|svg|webp|ico|woff2?)$/i.test(url.pathname)) {
    e.respondWith(caches.open(CACHE_NAME).then(async cache => {
      const cached = await cache.match(e.request);
      if (cached) return cached;
      const response = await fetch(e.request);
      if (response.ok) e.waitUntil(cache.put(e.request, response.clone()).catch(() => {}));
      return response;
    }));
  }
});

// Handle push notifications from server
self.addEventListener('push', (e) => {
  let data = { title: 'New Message', body: 'You have a new message!' };

  if (e.data) {
    try {
      data = e.data.json();
    } catch (err) {
      data.body = e.data.text();
    }
  }

  // Build notification options from server payload
  const options = {
    body: data.body,
    icon: data.icon || './assets/balance_logo.png',
    badge: data.badge || './assets/balance_logo.png',
    vibrate: data.vibrate || [200, 100, 200],
    tag: data.tag || 'dm-message',
    requireInteraction: data.requireInteraction || false,
    data: data.data || { url: './dashboard.html' }
  };

  // Add actions if provided
  if (data.actions) {
    options.actions = data.actions;
  }

  e.waitUntil(
    self.registration.showNotification(data.title, options)
  );
});

function getFeedCommentStoryId(notificationData) {
  const direct = notificationData.storyId || notificationData.story_id || notificationData.feedPostId || notificationData.feed_post_id;
  if (direct) return String(direct);

  const rawUrl = notificationData.url || '';
  try {
    const parsed = new URL(rawUrl, self.location.origin);
    return parsed.searchParams.get('story_id') || parsed.searchParams.get('feed_post_id') || '';
  } catch (_) {
    const match = String(rawUrl).match(/[?&](?:story_id|feed_post_id)=([^&#]+)/);
    return match ? decodeURIComponent(match[1]) : '';
  }
}

function getFeedCommentCommentId(notificationData) {
  const direct = notificationData.commentId || notificationData.comment_id || '';
  if (direct) return String(direct);

  const rawUrl = notificationData.url || '';
  try {
    const parsed = new URL(rawUrl, self.location.origin);
    return parsed.searchParams.get('comment_id') || '';
  } catch (_) {
    const match = String(rawUrl).match(/[?&]comment_id=([^&#]+)/);
    return match ? decodeURIComponent(match[1]) : '';
  }
}

function getFeedCommentOpenUrl(notificationData) {
  const storyId = getFeedCommentStoryId(notificationData);
  const commentId = getFeedCommentCommentId(notificationData);
  if (storyId) {
    const commentPart = commentId ? `&comment_id=${encodeURIComponent(commentId)}` : '';
    return `./dashboard.html?action=open_feed_post&story_id=${encodeURIComponent(storyId)}${commentPart}`;
  }
  if (notificationData.url) return notificationData.url;
  return './dashboard.html';
}

// Handle notification click
self.addEventListener('notificationclick', (e) => {
  e.notification.close();

  const notificationData = e.notification.data || {};
  const action = e.action; // Action button clicked

  e.waitUntil(
    clients.matchAll({ type: 'window', includeUnmatched: true }).then(clientList => {
      if (notificationData.type === 'client_checkin_ready') {
        for (const client of clientList) {
          if (client.url.includes('/dashboard.html') && 'focus' in client) {
            return client.focus().then(focused => {
              focused.postMessage({ type: 'client_checkin_ready' });
              return focused;
            });
          }
        }
        return clients.openWindow('./dashboard.html?checkin=ready');
      }
      if (notificationData.type === 'dispatcher_approval_ready') {
        return fetch('/.netlify/functions/approve-ig-dispatch-batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            batchId: notificationData.batchId || notificationData.batch_id || '',
            batchVersion: notificationData.batchVersion || notificationData.batch_version || '',
            recipientId: notificationData.recipientId || notificationData.recipient_id || '',
            approvalToken: notificationData.approvalToken || notificationData.approval_token || ''
          })
        }).then(function(response) {
          const status = response.ok ? 'approved' : (response.status === 409 ? 'stale' : 'failed');
          for (const client of clientList) {
            if (client.url.includes('dashboard.html') && 'focus' in client) {
              return client.focus().then(function(focused) {
                focused.postMessage({ type: 'dispatcher_approval_click', status: status });
                return focused;
              });
            }
          }
          if (clients.openWindow) {
            return clients.openWindow(`./dashboard.html?dispatch_approval=${encodeURIComponent(status)}`);
          }
        });
      }
      // Handle coach alert notifications — open admin dashboard
      if (notificationData.type === 'coach_checkins_ready') {
        for (let client of clientList) {
          if (client.url.includes('admin-dashboard.html') && 'focus' in client) {
            return client.focus().then(client => {
              client.postMessage({ type: 'coach_checkins_click' });
              return client;
            });
          }
        }
        if (clients.openWindow) {
          return clients.openWindow(notificationData.url || './admin-dashboard.html?tab=checkins');
        }
      }
      if (notificationData.type === 'dm_message' && notificationData.senderId === 'coach_alert') {
        for (let client of clientList) {
          if (client.url.includes('admin-dashboard.html') && 'focus' in client) {
            return client.focus().then(client => {
              client.postMessage({ type: 'coach_alert_click' });
              return client;
            });
          }
        }
        if (clients.openWindow) {
          return clients.openWindow('./admin-dashboard.html?tab=needs-you');
        }
      }
      // Handle Feed comment notifications
      else if (notificationData.type === 'feed_comment') {
        const storyId = getFeedCommentStoryId(notificationData);
        const commentId = getFeedCommentCommentId(notificationData);
        const openUrl = getFeedCommentOpenUrl(notificationData);

        for (let client of clientList) {
          if (client.url.includes('dashboard.html') && 'focus' in client) {
            return client.focus().then(client => {
              client.postMessage({
                type: 'feed_comment_click',
                storyId: storyId,
                commentId: commentId,
                url: openUrl
              });
              return client;
            });
          }
        }

        if (clients.openWindow) {
          return clients.openWindow(openUrl);
        }
      }
      // Handle DM message notifications
      else if (notificationData.type === 'dm_message') {
        const isGameInvite = (e.notification.body || '').includes('🎮') || (e.notification.title || '').includes('🎮');
        const senderId = notificationData.senderId || notificationData.sender_id || null;

        // Try to focus existing window
        for (let client of clientList) {
          if (client.url.includes('dashboard.html') && 'focus' in client) {
            return client.focus().then(client => {
              client.postMessage({
                type: 'dm_message_click',
                isGameInvite: isGameInvite,
                senderId: senderId
              });
              return client;
            });
          }
        }

        // If no window exists, open dashboard
        if (clients.openWindow) {
          if (isGameInvite && senderId) {
            return clients.openWindow(`./dashboard.html?action=game_invite&sender_id=${senderId}`);
          } else if (senderId) {
            return clients.openWindow(`./dashboard.html?action=open_dm&sender_id=${senderId}`);
          }
          return clients.openWindow('./dashboard.html');
        }
      }
      // Handle meal reminder notifications
      else if (notificationData.type === 'meal_reminder') {
        const mealType = notificationData.mealType || 'meal';

        // Try to focus existing window
        for (let client of clientList) {
          if (client.url.includes('dashboard.html') && 'focus' in client) {
            return client.focus().then(client => {
              // Send message to open meal input modal
              client.postMessage({
                type: 'open_meal_input',
                action: action, // 'log_photo' or 'log_text'
                mealType: mealType
              });
              return client;
            });
          }
        }

        // If no window exists, open new one with meal logging
        if (clients.openWindow) {
          const inputMethod = action === 'log_text' ? 'text' : 'photo';
          return clients.openWindow(`./dashboard.html?tab=meals&action=log&type=${mealType}&method=${inputMethod}`);
        }
      }
      else {
        // Regular notification - just open dashboard
        return clients.openWindow(notificationData.url || './dashboard.html');
      }
    })
  );
});

// Listen for messages from main app
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
