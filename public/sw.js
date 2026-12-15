// Service Worker for Haloo PWA, Message Web Push, and High-Priority Call Notifications

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

async function handlePushEvent(rawData) {
  let payload = {};
  try {
    payload = rawData ? rawData.json() : {};
  } catch {
    const text = rawData ? rawData.text() : "";
    payload = { type: "message", body: text };
  }

  const type = payload.type || "message";

  if (type === "call-cancelled") {
    const callId = payload.callId || "";
    if (callId) {
      const existing = await self.registration.getNotifications({ tag: `call-${callId}` });
      for (const notif of existing) {
        notif.close();
      }
    }
    const missedTitle = payload.callerName || "Haloo";
    const missedBody =
      payload.body ||
      (payload.callType === "video" ? "Đã nhỡ cuộc gọi video" : "Cuộc gọi nhỡ");
    await self.registration.showNotification(missedTitle, {
      body: missedBody,
      icon: payload.callerAvatar || "/logo-transparent.png",
      badge: "/logo-transparent.png",
      tag: callId ? `missed-${callId}` : "missed-call",
      requireInteraction: false,
      data: {
        type: "missed-call",
        conversationId: payload.conversationId || "",
        url: "/",
      },
    });
    return;
  }

  if (type === "call-invite") {
    const callId = payload.callId || "";
    const callType = payload.callType === "video" ? "video" : "audio";
    const title = payload.callerName || payload.title || "Haloo";
    const body =
      payload.body ||
      (callType === "video" ? "Cuộc gọi video đến..." : "Cuộc gọi thoại đến...");
    const callUrl = callId ? `/call/${encodeURIComponent(callId)}?autoAnswer=1` : "/";

    await self.registration.showNotification(title, {
      body,
      icon: payload.callerAvatar || "/logo-transparent.png",
      badge: "/logo-transparent.png",
      tag: callId ? `call-${callId}` : "call-incoming",
      requireInteraction: true,
      renotify: true,
      vibrate: [500, 300, 500, 300, 500, 300, 500],
      actions: [
        { action: "accept", title: payload.acceptLabel || "Nghe máy" },
        { action: "decline", title: payload.declineLabel || "Từ chối" },
      ],
      data: {
        type: "call-invite",
        callId,
        conversationId: payload.conversationId || "",
        callType,
        url: callUrl,
      },
    });
    return;
  }

  // Default: new chat message notification grouped per conversation (`tag: msg-<conversationId>`)
  const conversationId = payload.conversationId || "";
  const windowClients = await self.clients.matchAll({
    type: "window",
    includeUncontrolled: true,
  });
  const hasVisibleFocusedClient = windowClients.some(
    (client) =>
      client.origin === self.location.origin &&
      client.focused &&
      client.visibilityState === "visible",
  );
  if (hasVisibleFocusedClient) {
    return;
  }

  const senderTitle = payload.senderName || "Haloo";
  const messageBody = payload.body || "Tin nhắn mới";
  await self.registration.showNotification(senderTitle, {
    body: messageBody,
    icon: payload.senderAvatar || "/logo-transparent.png",
    badge: "/logo-transparent.png",
    tag: conversationId ? `msg-${conversationId}` : "msg-general",
    renotify: true,
    data: {
      type: "message",
      conversationId,
      url: conversationId
        ? `/?openConversation=${encodeURIComponent(conversationId)}`
        : "/",
    },
  });
}

self.addEventListener("push", (event) => {
  event.waitUntil(handlePushEvent(event.data));
});

async function handleNotificationClick(event) {
  const notification = event.notification;
  const action = event.action;
  const data = notification.data || {};
  notification.close();

  // Handle "Từ chối" directly in background without opening a browser window
  if (action === "decline" && data.callId) {
    try {
      await fetch("/api/calls/respond", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          callId: data.callId,
          action: "decline",
        }),
      });
    } catch {
      // Ignore network errors during background decline.
    }
    return;
  }

  // Handle "Nghe máy" or tapping a call-invite notification
  if (data.type === "call-invite" && data.callId) {
    const answerUrl = new URL(
      `/call/${encodeURIComponent(data.callId)}?autoAnswer=1`,
      self.location.origin,
    ).toString();
    const windowClients = await self.clients.matchAll({
      type: "window",
      includeUncontrolled: true,
    });
    for (const client of windowClients) {
      if (client.origin === self.location.origin && "focus" in client) {
        const focused = await client.focus();
        if (focused && "postMessage" in focused) {
          focused.postMessage({
            type: "haloo:answer-call",
            callId: data.callId,
            conversationId: data.conversationId || "",
            callType: data.callType || "audio",
          });
          return;
        }
      }
    }
    if (self.clients.openWindow) {
      await self.clients.openWindow(answerUrl);
    }
    return;
  }

  // Handle message / missed-call notifications -> open target conversation
  const conversationId = data.conversationId;
  const targetUrl = new URL(data.url || "/", self.location.origin);
  if (typeof conversationId === "string" && conversationId.length > 0) {
    targetUrl.searchParams.set("openConversation", conversationId);
  }

  const windowClients = await self.clients.matchAll({
    type: "window",
    includeUncontrolled: true,
  });
  for (const client of windowClients) {
    const clientUrl = new URL(client.url);
    if (
      clientUrl.origin === self.location.origin &&
      clientUrl.pathname === "/" &&
      "focus" in client
    ) {
      const focused = await client.focus();
      if (focused && "postMessage" in focused && conversationId) {
        focused.postMessage({ type: "haloo:open-conversation", conversationId });
      }
      return;
    }
  }
  if (self.clients.openWindow) {
    await self.clients.openWindow(targetUrl.toString());
  }
}

self.addEventListener("notificationclick", (event) => {
  event.waitUntil(handleNotificationClick(event));
});
