"use client";

import { useAppSettings } from "@/hooks/use-app-settings";
import { translateUiText } from "@/lib/i18n/ui-translations";

export function LocalizedText({ text }: { text: string }) {
  const { language } = useAppSettings();
  return <>{translateUiText(text, language)}</>;
}
