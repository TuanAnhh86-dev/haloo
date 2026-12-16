"use client";

import { useEffect, useState } from "react";
import { useAppSettings } from "@/hooks/use-app-settings";
import { formatPresenceLabel, isPresenceVisibleStatus, type UserPresence } from "@/lib/chat/presence";

export function PresenceLabel({
  presence,
  className,
  role,
  showTitle = false,
}: {
  presence: UserPresence;
  className?: string;
  role?: string;
  showTitle?: boolean;
}) {
  const [, setTick] = useState(0);
  useAppSettings();

  useEffect(() => {
    if (presence.status !== "recent") return;
    const intervalId = window.setInterval(() => {
      setTick((tick) => tick + 1);
    }, 15_000);
    return () => window.clearInterval(intervalId);
  }, [presence.status]);

  if (!isPresenceVisibleStatus(presence)) return null;

  const label = formatPresenceLabel(presence);
  if (!label) return null;

  return (
    <span className={className} role={role} title={showTitle ? label : undefined}>
      {label}
    </span>
  );
}
