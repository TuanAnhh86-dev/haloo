import type { SupabaseClient } from "@supabase/supabase-js";

const EVENT = "password_changed";

export async function notifyOtherSessionsOfPasswordChange(
  client: SupabaseClient,
  userId: string,
) {
  const channel = client.channel(`security-session:${userId}`, {
    config: { private: true },
  });
  try {
    await new Promise<void>((resolve) => {
      const timeout = window.setTimeout(resolve, 2500);
      channel.subscribe((status) => {
        if (status === "SUBSCRIBED") {
          window.clearTimeout(timeout);
          resolve();
        }
      });
    });
    await channel.send({ type: "broadcast", event: EVENT, payload: { at: Date.now() } });
  } finally {
    await client.removeChannel(channel);
  }
}

export function subscribeToPasswordChange(
  client: SupabaseClient,
  userId: string,
  onPasswordChange: () => void,
) {
  const channel = client
    .channel(`security-session:${userId}`, { config: { private: true } })
    .on("broadcast", { event: EVENT }, onPasswordChange)
    .subscribe();
  return () => {
    void client.removeChannel(channel);
  };
}
