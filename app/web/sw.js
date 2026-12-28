self.addEventListener("install", () => self.skipWaiting()); self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("push", (e) => { const m = e.data ? e.data.json() : {}; e.waitUntil(self.registration.showNotification(m.title || "FlatFootWorks", { body: m.body || "", icon: "/icon-180.png", data: { url: m.url || "/" } })); });
self.addEventListener("notificationclick", (e) => { e.notification.close(); e.waitUntil(self.clients.openWindow(e.notification.data.url)); });
