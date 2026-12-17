// Sert seulement aux notifications du site : toucher une notification ouvre la bonne page. Rien n'est mis en cache.
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL('./#' + (e.notification.data || 'jour'), self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async list => {
    const page = list.find(c => c.url.startsWith(self.registration.scope));
    if (!page) return self.clients.openWindow(url);
    await page.focus();
    page.postMessage({ open: e.notification.data || 'jour' });
  }));
});
