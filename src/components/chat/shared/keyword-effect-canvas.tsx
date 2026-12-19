"use client";

import { useEffect, useRef } from "react";
import type { KeywordEffectType } from "@/types/chat";

type Particle = {
  kind: "confetti" | "snow";
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rotation: number;
  vr: number;
  color: string;
  emoji: string | null;
  ageMs: number;
  maxAgeMs: number;
  swayOffset: number;
};

const MAX_ACTIVE_PARTICLES = 64;
const CONFETTI_COLORS = ["#D97757", "#EAB308", "#2D6A4F", "#3B82F6", "#EC4899", "#F59E0B"];
const SNOW_COLORS = ["#FFFFFF", "#E2E8F0", "#CBD5E1"];

export function KeywordEffectOverlay({
  effect,
  icon,
  triggerKey,
  sourceMessageId,
  originClientPoint,
  onComplete,
}: {
  effect: KeywordEffectType | null;
  icon?: string;
  triggerKey: number;
  sourceMessageId?: string | null;
  originClientPoint?: { clientX: number; clientY: number } | null;
  onComplete?: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const particlesRef = useRef<Particle[]>([]);
  const rafIdRef = useRef<number | null>(null);
  const lastFrameTimeRef = useRef<number>(0);
  const onCompleteRef = useRef(onComplete);
  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  useEffect(() => {
    if (!effect || triggerKey <= 0) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (prefersReducedMotion) {
      const t = window.setTimeout(() => onCompleteRef.current?.(), 450);
      return () => window.clearTimeout(t);
    }

    const parent = canvas.parentElement;
    const parentRect = parent?.getBoundingClientRect();
    const width = Math.max(240, Math.round(parentRect?.width ?? parent?.clientWidth ?? window.innerWidth));
    const height = Math.max(240, Math.round(parentRect?.height ?? parent?.clientHeight ?? window.innerHeight));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }

    const normalizedEffect: "confetti" | "snow" = effect === "snow" ? "snow" : "confetti";
    const resolvedIcon = icon?.trim() || (normalizedEffect === "snow" ? "❄️" : "🎉");

    let emitX = width * 0.78;
    let emitY = height * 0.84;

    if (normalizedEffect === "confetti" && parentRect) {
      if (originClientPoint) {
        emitX = Math.max(24, Math.min(width - 24, originClientPoint.clientX - parentRect.left));
        emitY = Math.max(36, Math.min(height - 20, originClientPoint.clientY - parentRect.top));
      } else if (sourceMessageId && parent) {
        const messageNodes = parent.querySelectorAll<HTMLElement>("[data-message-id]");
        let matchedNode: HTMLElement | null = null;
        for (const node of messageNodes) {
          if (node.dataset.messageId === sourceMessageId) {
            matchedNode = node;
            break;
          }
        }
        if (matchedNode) {
          const rect = matchedNode.getBoundingClientRect();
          emitX = Math.max(28, Math.min(width - 28, rect.left + rect.width / 2 - parentRect.left));
          emitY = Math.max(40, Math.min(height - 16, rect.top + Math.min(rect.height * 0.35, 24) - parentRect.top));
        }
      }
    }

    const burstCount = normalizedEffect === "snow" ? 16 : 18;
    const spawned: Particle[] = Array.from({ length: burstCount }, (_, idx) => {
      if (normalizedEffect === "confetti") {
        // Firework fan erupting upward from the message together with the chosen icon
        const angle = -Math.PI / 2 + (Math.random() - 0.5) * 1.15;
        const speed = 5.4 + Math.random() * 4.4;
        const showEmoji = idx % 2 === 0;
        return {
          kind: "confetti",
          x: emitX + (Math.random() - 0.5) * 18,
          y: emitY,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          size: showEmoji ? 17 + Math.random() * 5 : 6 + Math.random() * 4,
          rotation: Math.random() * Math.PI * 2,
          vr: (Math.random() - 0.5) * 0.16,
          color: CONFETTI_COLORS[idx % CONFETTI_COLORS.length],
          emoji: showEmoji ? resolvedIcon : null,
          ageMs: 0,
          maxAgeMs: 1250 + Math.random() * 350,
          swayOffset: Math.random() * Math.PI * 2,
        };
      }

      const showEmoji = idx % 3 !== 0;
      return {
        kind: "snow",
        x: Math.random() * width,
        y: -14 - Math.random() * 80,
        vx: (Math.random() - 0.5) * 0.5,
        vy: 1.5 + Math.random() * 1.2,
        size: showEmoji ? 15 + Math.random() * 5 : 3 + Math.random() * 2.5,
        rotation: (Math.random() - 0.5) * 0.5,
        vr: (Math.random() - 0.5) * 0.04,
        color: SNOW_COLORS[idx % SNOW_COLORS.length],
        emoji: showEmoji ? resolvedIcon : null,
        ageMs: 0,
        maxAgeMs: 2100 + Math.random() * 600,
        swayOffset: Math.random() * Math.PI * 2,
      };
    });

    const pool = particlesRef.current;
    pool.push(...spawned);
    if (pool.length > MAX_ACTIVE_PARTICLES) {
      pool.splice(0, pool.length - MAX_ACTIVE_PARTICLES);
    }

    if (rafIdRef.current !== null) {
      return;
    }

    lastFrameTimeRef.current = performance.now();

    const step = (now: number) => {
      const frameDeltaMs = Math.min(34, Math.max(8, now - lastFrameTimeRef.current));
      lastFrameTimeRef.current = now;
      const dt = frameDeltaMs / 16.667;

      const curWidth = canvas.width;
      const curHeight = canvas.height;
      ctx.clearRect(0, 0, curWidth, curHeight);

      const activePool = particlesRef.current;
      let writeIdx = 0;

      for (let i = 0; i < activePool.length; i += 1) {
        const p = activePool[i];
        p.ageMs += frameDeltaMs;
        if (p.ageMs >= p.maxAgeMs || p.y > curHeight + 36) {
          continue;
        }

        if (p.kind === "confetti") {
          p.vx *= Math.pow(0.985, dt);
          p.vy = Math.min(4.8, p.vy + 0.19 * dt);
          p.x += p.vx * dt;
          p.y += p.vy * dt;
        } else {
          p.x += (p.vx + Math.sin(p.ageMs * 0.004 + p.swayOffset) * 0.55) * dt;
          p.y += p.vy * dt;
        }
        p.rotation += p.vr * dt;

        const lifeRatio = p.ageMs / p.maxAgeMs;
        const alpha = lifeRatio > 0.68 ? Math.max(0, 1 - (lifeRatio - 0.68) / 0.32) : 0.96;

        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation);

        if (p.emoji) {
          ctx.font = `${Math.round(p.size)}px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(p.emoji, 0, 0);
        } else if (p.kind === "confetti") {
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.size * 0.5, -p.size * 0.25, p.size, p.size * 0.5);
        } else {
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(0, 0, p.size, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();

        activePool[writeIdx] = p;
        writeIdx += 1;
      }

      activePool.length = writeIdx;

      if (activePool.length > 0) {
        rafIdRef.current = window.requestAnimationFrame(step);
      } else {
        rafIdRef.current = null;
        ctx.clearRect(0, 0, curWidth, curHeight);
        onCompleteRef.current?.();
      }
    };

    rafIdRef.current = window.requestAnimationFrame(step);
  }, [effect, icon, originClientPoint, sourceMessageId, triggerKey]);

  useEffect(() => {
    const canvas = canvasRef.current;
    return () => {
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      particlesRef.current = [];
      if (canvas) {
        const ctx = canvas.getContext("2d");
        ctx?.clearRect(0, 0, canvas.width, canvas.height);
      }
    };
  }, []);

  if (!effect || triggerKey <= 0) return null;

  return (
    <canvas
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-[75] size-full"
      ref={canvasRef}
    />
  );
}
