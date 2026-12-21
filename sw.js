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
