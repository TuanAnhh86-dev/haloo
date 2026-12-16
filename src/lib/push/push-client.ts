"use client";

let registrationPromise: Promise<ServiceWorkerRegistration | null> | null = null;

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replaceAll("-", "+").replaceAll("_", "/");
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function registerHalooServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) {
    return null;
  }
  if (!registrationPromise) {
    registrationPromise = navigator.serviceWorker
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .then((reg) => {
        void reg.update().catch(() => {});
        return reg;
      })
      .catch(() => {
        registrationPromise = null;
        return null;
      });
  }
  return registrationPromise;
}

export async function syncBrowserPushSubscription(): Promise<{
  ok: boolean;
  reason?: "unsupported" | "permission-denied" | "missing-vapid" | "failed";
}> {
  if (
    typeof window === "undefined" ||
    !("serviceWorker" in navigator) ||
    !("PushManager" in window) ||
    !("Notification" in window)
  ) {
    return { ok: false, reason: "unsupported" };
  }

  if (Notification.permission !== "granted") {
    return { ok: false, reason: "permission-denied" };
  }

  const vapidPublicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() ?? "";
  if (!vapidPublicKey) {
    return { ok: false, reason: "missing-vapid" };
  }

  try {
    const registration = await registerHalooServiceWorker();
    if (!registration) return { ok: false, reason: "failed" };

    const readyReg = await navigator.serviceWorker.ready.catch(() => registration);
    let subscription = await readyReg.pushManager.getSubscription();
    if (!subscription) {
      subscription = await readyReg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
      });
    }

    const json = subscription.toJSON();
    const endpoint = json.endpoint ?? subscription.endpoint;
    const p256dh = json.keys?.p256dh ?? "";
    const auth = json.keys?.auth ?? "";
    if (!endpoint || !p256dh || !auth) {
      return { ok: false, reason: "failed" };
    }

    const response = await fetch("/api/push/subscription", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        endpoint,
        p256dh,
        auth,
        userAgent: typeof navigator !== "undefined" ? navigator.userAgent : null,
      }),
    });
    return { ok: response.ok, ...(response.ok ? {} : { reason: "failed" }) };
  } catch {
    return { ok: false, reason: "failed" };
  }
}

export async function unsubscribeBrowserPushSubscription(): Promise<void> {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager?.getSubscription();
    if (!subscription) return;
    const endpoint = subscription.endpoint;
    await fetch("/api/push/subscription", {
      method: "DELETE",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint }),
    }).catch(() => {});
    await subscription.unsubscribe().catch(() => {});
  } catch {
    // Ignore unsupported push teardown failures.
  }
}
