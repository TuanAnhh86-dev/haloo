"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const closeDuration = 220;

export function useAnimatedClose(onClose: () => void) {
  const [isClosing, setIsClosing] = useState(false);
  const timeoutRef = useRef<number | null>(null);

  const closeWithAnimation = useCallback(() => {
    if (timeoutRef.current !== null) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      onClose();
      return;
    }

    setIsClosing(true);
    timeoutRef.current = window.setTimeout(() => {
      timeoutRef.current = null;
      onClose();
    }, closeDuration);
  }, [onClose]);

  useEffect(() => () => {
    if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current);
  }, []);

  return { isClosing, closeWithAnimation };
}
