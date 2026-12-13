"use client";

import { useSyncExternalStore } from "react";
import {
  getAppSettingsServerSnapshot,
  getAppSettingsSnapshot,
  subscribeToAppSettingsStore,
} from "@/lib/chat/app-settings";

export function useAppSettings() {
  return useSyncExternalStore(
    subscribeToAppSettingsStore,
    getAppSettingsSnapshot,
    getAppSettingsServerSnapshot,
  );
}
