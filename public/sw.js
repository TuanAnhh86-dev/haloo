// Service Worker v3 for Haloo PWA, Message Web Push, and High-Priority Call Notifications

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

function isSameOriginClient(client) {
  if (!client || typeof client.url !== "string") return false;
  try {
    return new URL(client.url).origin === self.location.origin;
  } catch {
    return false;
  }
}

const CALL_HANDOFF_CACHE = "haloo-call-handoff";
const CALL_HANDOFF_KEY = "/__haloo_pending_answer";

function broadcastSwCallAction(payload) {
  if (typeof BroadcastChannel === "undefined") return;
  try {
    const channel = new BroadcastChannel("haloo:sw-call-action");
    channel.postMessage(payload);
    channel.close();
  } catch {
    // Ignore BroadcastChannel errors on restricted browsers.
  }
}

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
    const callUrl = callId
      ? `/?answerCall=${encodeURIComponent(callId)}${payload.conversationId ? `&openConversation=${encodeURIComponent(payload.conversationId)}` : ""}`
      : "/";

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

  if (type === "friend-request" || type === "friend-accepted") {
    const windowClients = await self.clients.matchAll({
      type: "window",
      includeUncontrolled: true,
    });
    const hasVisibleFocusedClient = windowClients.some(
      (client) =>
        isSameOriginClient(client) &&
        client.focused &&
        client.visibilityState === "visible",
    );
    if (hasVisibleFocusedClient) {
      return;
    }

    const title = payload.senderName || "Haloo";
    const friendBody =
      payload.body ||
      (type === "friend-request"
        ? "Đã gửi cho bạn lời mời kết bạn"
        : "Đã chấp nhận lời mời kết bạn");
    await self.registration.showNotification(title, {
      body: friendBody,
      icon: payload.senderAvatar || "/logo-transparent.png",
      badge: "/logo-transparent.png",
      tag: payload.senderId ? `friend-${type}-${payload.senderId}` : `friend-${type}`,
      renotify: true,
      data: {
        type,
        url: "/?openFriendRequests=1",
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
      isSameOriginClient(client) &&
      client.focused &&
      client.visibilityState === "visible",
  );
  if (hasVisibleFocusedClient) {
    return;
  }

  const isMessageRequest = Boolean(payload.isMessageRequest);
  const senderTitle = isMessageRequest
    ? `${payload.senderName || "Haloo"} (Tin nhắn chờ)`
    : payload.senderName || "Haloo";
  const messageBody = payload.body || (isMessageRequest ? "Tin nhắn chờ mới" : "Tin nhắn mới");
  await self.registration.showNotification(senderTitle, {
    body: messageBody,
    icon: payload.senderAvatar || "/logo-transparent.png",
    badge: "/logo-transparent.png",
    tag: conversationId ? `msg-${conversationId}` : "msg-general",
    renotify: true,
    data: {
      type: "message",
      conversationId,
      isMessageRequest,
      url: conversationId
        ? `/?openConversation=${encodeURIComponent(conversationId)}${isMessageRequest ? "&box=requests" : ""}`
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
      const cache = await caches.open(CALL_HANDOFF_CACHE);
      await cache.delete(CALL_HANDOFF_KEY);
    } catch {
      // Ignore Cache API errors on restricted browsers.
    }
    broadcastSwCallAction({
      type: "haloo:decline-call",
      callId: data.callId,
    });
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

  // Handle "Nghe máy" or tapping anywhere on a call-invite notification -> auto-accept immediately
  if (data.type === "call-invite" && data.callId) {
    try {
      const stale = await self.registration.getNotifications({ tag: `call-${data.callId}` });
      for (const notif of stale) {
        notif.close();
      }
    } catch {
      // Ignore getNotifications failures.
    }

    const answerPayload = {
      type: "haloo:answer-call",
      callId: data.callId,
      conversationId: data.conversationId || "",
      callType: data.callType || "audio",
    };
    const answerHomeUrl = new URL(
      `/?answerCall=${encodeURIComponent(data.callId)}${data.conversationId ? `&openConversation=${encodeURIComponent(data.conversationId)}` : ""}`,
      self.location.origin,
    ).toString();

    broadcastSwCallAction(answerPayload);
    try {
      const cache = await caches.open(CALL_HANDOFF_CACHE);
      await cache.put(
        CALL_HANDOFF_KEY,
        new Response(JSON.stringify({ ...answerPayload, at: Date.now() }), {
          headers: { "Content-Type": "application/json" },
        }),
      );
    } catch {
      // Ignore Cache API errors on restricted browsers.
    }

    const windowClients = await self.clients.matchAll({
      type: "window",
      includeUncontrolled: true,
    });
    const sameOriginClients = windowClients
      .filter((client) => isSameOriginClient(client))
      .sort((a, b) => {
        const aUrl = new URL(a.url);
        const bUrl = new URL(b.url);
        const aScore =
          (a.visibilityState === "visible" ? 0 : 10) +
          (aUrl.pathname === "/" ? 0 : aUrl.pathname.startsWith("/call") ? 1 : 5);
        const bScore =
          (b.visibilityState === "visible" ? 0 : 10) +
          (bUrl.pathname === "/" ? 0 : bUrl.pathname.startsWith("/call") ? 1 : 5);
        return aScore - bScore;
      });

    for (const client of sameOriginClients) {
      if (client.visibilityState === "visible") {
        try {
          if ("postMessage" in client) {
            client.postMessage(answerPayload);
          }
        } catch {
          // Ignore postMessage failure.
        }
        if ("focus" in client) {
          try {
            const focused = await client.focus();
            const target = focused || client;
            if (target && "postMessage" in target) {
              target.postMessage(answerPayload);
            }
            broadcastSwCallAction(answerPayload);
            return;
          } catch {
            // Fall through if focus failed.
          }
        }
      }

      // Backgrounded / suspended / MIUI-frozen tab: navigate straight to `/?answerCall=...`
      // so the page never wakes up frozen on the Accept/Decline overlay.
      if ("navigate" in client) {
        try {
          const navigated = await client.navigate(answerHomeUrl);
          const target = navigated || client;
          if ("focus" in target) {
            await target.focus();
          }
          if ("postMessage" in target) {
            target.postMessage(answerPayload);
          }
          broadcastSwCallAction(answerPayload);
          return;
        } catch {
          // Fall through if navigate is unsupported or rejected.
        }
      }

      try {
        if ("postMessage" in client) {
          client.postMessage(answerPayload);
        }
      } catch {
        // Ignore postMessage failure before focus.
      }
      if ("focus" in client) {
        try {
          const focused = await client.focus();
          const target = focused || client;
          if (target && "postMessage" in target) {
            target.postMessage(answerPayload);
          }
          broadcastSwCallAction(answerPayload);
          return;
        } catch {
          // Focus rejected on mobile backgrounded tab; try next or openWindow below.
        }
      }
    }
    if (self.clients.openWindow) {
      await self.clients.openWindow(answerHomeUrl);
    }
    return;
  }

  // Handle friend-request / friend-accepted notifications -> open Friend Requests view
  if (data.type === "friend-request" || data.type === "friend-accepted") {
    const targetUrl = new URL("/?openFriendRequests=1", self.location.origin).toString();
    const windowClients = await self.clients.matchAll({
      type: "window",
      includeUncontrolled: true,
    });
    for (const client of windowClients) {
      let clientUrl;
      try {
        clientUrl = new URL(client.url);
      } catch {
        continue;
      }
      if (
        clientUrl.origin === self.location.origin &&
        clientUrl.pathname === "/" &&
        "focus" in client
      ) {
        const focused = await client.focus();
        const target = focused || client;
        if (target && "postMessage" in target) {
          target.postMessage({ type: "haloo:open-friend-requests" });
        }
        return;
      }
    }
    if (self.clients.openWindow) {
      await self.clients.openWindow(targetUrl);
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
    let clientUrl;
    try {
      clientUrl = new URL(client.url);
    } catch {
      continue;
    }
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
