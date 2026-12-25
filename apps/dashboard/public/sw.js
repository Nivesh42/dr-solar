// Shows office alerts even when the dashboard tab is closed (the browser itself must be running).
self.addEventListener('push', (e) => {
  let d = {};
  try {
    d = e.data.json();
  } catch {}
  e.waitUntil(self.registration.showNotification(d.title || 'Dr Solar', { body: d.body || '', data: { url: d.url || '/' } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || '/', self.location.origin).href;
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (tabs) => {
      const tab = tabs[0];
      if (!tab) return self.clients.openWindow(url);
      await tab.focus();
      return tab.navigate(url).catch(() => self.clients.openWindow(url));
    }),
  );
});
