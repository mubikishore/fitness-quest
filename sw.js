/* Fitness Quest service worker — notifications only.
   iPhone home-screen apps cannot use the `new Notification()` constructor;
   notifications must go through registration.showNotification(), which
   needs this worker registered. No fetch handler and no caching, so the
   page itself can never go stale. */
self.addEventListener('install', function (event) {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', function (event) {
  event.waitUntil(self.clients.claim());
});

/* Real Web Push from the Cloudflare Worker (hourly cron). Payload is
   JSON {title, body, tag, data:{kind}}; fall back gracefully. */
self.addEventListener('push', function (event) {
  var payload = {};
  try { payload = event.data ? event.data.json() : {}; }
  catch (e) {
    try { payload = { title: event.data.text() }; } catch (e2) { payload = {}; }
  }
  var title = payload.title || '✍️ What are you doing right now?';
  event.waitUntil(self.registration.showNotification(title, {
    body: payload.body || 'Log this hour in Fitness Quest — one tap.',
    tag: payload.tag || 'fitness-quest-activity',
    data: payload.data || { kind: 'activity' },
  }));
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var kind = event.notification.data && event.notification.data.kind;
  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(function (clients) {
        for (var i = 0; i < clients.length; i++) {
          var client = clients[i];
          if ('focus' in client) {
            client.postMessage({ kind: kind });
            return client.focus();
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow('./');
        }
        return undefined;
      })
  );
});
