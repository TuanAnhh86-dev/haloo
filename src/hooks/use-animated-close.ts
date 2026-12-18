"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const closeDuration = 220;

export function useAnimatedClose(onClose: () => void, isOpen = true) {
  const [isClosing, setIsClosing] = useState(false);
  const timeoutRef = useRef<number | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    if (timeoutRef.current !== null) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  }, [isOpen]);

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

  return { isClosing: isClosing && !isOpen, closeWithAnimation };
}
