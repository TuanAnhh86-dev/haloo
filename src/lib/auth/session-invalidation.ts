import type { SupabaseClient } from "@supabase/supabase-js";

const EVENT = "password_changed";

async function syncRealtimeSessionToken(client: SupabaseClient) {
  try {
    const { data } = await client.auth.getSession();
    const token = data.session?.access_token;
    if (token) {
      await client.realtime.setAuth(token);
    }
  } catch {
    // Keep existing realtime auth state if session fetch fails transiently.
  }
}

export async function notifyOtherSessionsOfPasswordChange(
  client: SupabaseClient,
  userId: string,
) {
  await syncRealtimeSessionToken(client);
  const channel = client.channel(`security-session:${userId}`, {
    config: {
      broadcast: { self: false },
      private: true,
    },
  });
  try {
    const subscribed = await new Promise<boolean>((resolve) => {
      let settled = false;
      const timeout = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        resolve(false);
      }, 2500);
      channel.subscribe((status) => {
        if (settled) return;
        if (status === "SUBSCRIBED") {
          settled = true;
          window.clearTimeout(timeout);
          resolve(true);
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          settled = true;
          window.clearTimeout(timeout);
          resolve(false);
        }
      });
    });

    if (subscribed) {
      await channel.send({ type: "broadcast", event: EVENT, payload: { at: Date.now() } });
    } else {
      await channel.httpSend(EVENT, { at: Date.now() }, { timeout: 2500 }).catch(() => {});
    }
  } finally {
    await client.removeChannel(channel);
  }
}

export function subscribeToPasswordChange(
  client: SupabaseClient,
  userId: string,
  onPasswordChange: () => void,
) {
  let active = true;
  let channel: ReturnType<SupabaseClient["channel"]> | null = null;

  void syncRealtimeSessionToken(client).then(() => {
    if (!active) return;
    channel = client
      .channel(`security-session:${userId}`, {
        config: {
          broadcast: { self: false },
          private: true,
        },
      })
      .on("broadcast", { event: EVENT }, () => {
        if (active) onPasswordChange();
      })
      .subscribe();
  });

  return () => {
    active = false;
    if (channel) {
      void client.removeChannel(channel);
    }
  };
}
