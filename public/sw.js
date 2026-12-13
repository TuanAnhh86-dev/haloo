// Service Worker for Haloo Push and Call Notifications
self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const notificationData = event.notification.data || {};
  const conversationId = notificationData.conversationId;
  const url = new URL(notificationData.url || "/", self.location.origin);
  if (typeof conversationId === "string" && conversationId.length > 0) {
    url.searchParams.set("openConversation", conversationId);
  }

  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((windowClients) => {
        for (const client of windowClients) {
          const clientUrl = new URL(client.url);
          if (conversationId && clientUrl.origin === self.location.origin && clientUrl.pathname === "/" && "focus" in client) {
            return client.focus().then((focusedClient) => {
              if ("postMessage" in focusedClient) {
                focusedClient.postMessage({ type: "haloo:open-conversation", conversationId });
              }
            });
          }
          const targetPath = `${url.pathname}${url.search}${url.hash}`;
          if (!conversationId && client.url.includes(targetPath) && "focus" in client) {
            return client.focus();
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(url.toString());
        }
      }),
  );
});
