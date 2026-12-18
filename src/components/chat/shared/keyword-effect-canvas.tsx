"use client";

import { useEffect, useRef } from "react";
import type { KeywordEffectType } from "@/types/chat";

type Particle = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rotation: number;
  vr: number;
  color: string;
  alpha: number;
  swayOffset: number;
};

const PALETTES: Record<KeywordEffectType, string[]> = {
  confetti: ["#D97757", "#EAB308", "#2D6A4F", "#3B82F6", "#EC4899", "#F59E0B"],
  snow: ["#FFFFFF", "#E2E8F0", "#CBD5E1"],
  hearts: ["#E11D48", "#FB7185", "#F43F5E", "#D97757"],
  sparkles: ["#FBBF24", "#FDE68A", "#D97757", "#FFFFFF"],
};

export function KeywordEffectOverlay({
  effect,
  icon,
  triggerKey,
  onComplete,
}: {
  effect: KeywordEffectType | null;
  icon?: string;
  triggerKey: number;
  onComplete?: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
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
      const t = window.setTimeout(() => onCompleteRef.current?.(), 600);
      return () => window.clearTimeout(t);
    }

    const parent = canvas.parentElement;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(240, parent?.clientWidth ?? window.innerWidth);
    const height = Math.max(240, parent?.clientHeight ?? window.innerHeight);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const colors = PALETTES[effect];
    const count = effect === "snow" ? 42 : 48;
    const particles: Particle[] = Array.from({ length: count }, (_, idx) => {
      const isBurst = effect === "confetti" || effect === "sparkles";
      return {
        x: Math.random() * width,
        y: isBurst ? -15 - Math.random() * (height * 0.25) : effect === "hearts" ? height + 10 + Math.random() * 60 : -20 - Math.random() * height * 0.4,
        vx: (Math.random() - 0.5) * (effect === "snow" ? 0.9 : 2.8),
        vy:
          effect === "hearts"
            ? -(1.6 + Math.random() * 2.1)
            : effect === "snow"
              ? 1.1 + Math.random() * 1.4
              : 2.2 + Math.random() * 2.6,
        size:
          effect === "confetti"
            ? 6 + Math.random() * 6
            : effect === "hearts"
              ? 9 + Math.random() * 7
              : effect === "sparkles"
                ? 5 + Math.random() * 6
                : 3 + Math.random() * 4.5,
        rotation: Math.random() * Math.PI * 2,
        vr: (Math.random() - 0.5) * 0.14,
        color: colors[idx % colors.length],
        alpha: 0.95,
        swayOffset: Math.random() * Math.PI * 2,
      };
    });

    const DURATION_MS = 2700;
    const startedAt = performance.now();
    let frameId = 0;
    let lastTime = startedAt;

    const drawHeart = (size: number) => {
      const s = size * 0.55;
      ctx.beginPath();
      ctx.moveTo(0, s * 0.35);
      ctx.bezierCurveTo(s, -s * 0.55, s * 1.5, s * 0.45, 0, s * 1.35);
      ctx.bezierCurveTo(-s * 1.5, s * 0.45, -s, -s * 0.55, 0, s * 0.35);
      ctx.fill();
    };

    const drawSparkle = (size: number) => {
      ctx.beginPath();
      for (let i = 0; i < 4; i += 1) {
        const angle = (i * Math.PI) / 2;
        ctx.lineTo(Math.cos(angle) * size, Math.sin(angle) * size);
        ctx.lineTo(Math.cos(angle + Math.PI / 4) * (size * 0.32), Math.sin(angle + Math.PI / 4) * (size * 0.32));
      }
      ctx.closePath();
      ctx.fill();
    };

    const step = (now: number) => {
      const elapsed = now - startedAt;
      const dt = Math.min(32, Math.max(8, now - lastTime)) / 16.667;
      lastTime = now;
      ctx.clearRect(0, 0, width, height);

      const fadeProgress = elapsed > DURATION_MS - 600
        ? Math.max(0, 1 - (elapsed - (DURATION_MS - 600)) / 600)
        : 1;

      for (const p of particles) {
        p.x += (p.vx + Math.sin(elapsed * 0.004 + p.swayOffset) * 0.45) * dt;
        p.y += p.vy * dt;
        p.rotation += p.vr * dt;
        if (effect === "confetti") {
          p.vy = Math.min(4.8, p.vy + 0.02 * dt);
        }

        ctx.save();
        ctx.globalAlpha = Math.max(0, p.alpha * fadeProgress);
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation);
        ctx.fillStyle = p.color;

        if (icon) {
          ctx.font = `${Math.max(16, p.size * 2.4)}px system-ui, sans-serif`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(icon, 0, 0);
          ctx.restore();
          continue;
        }

        if (effect === "confetti") {
          ctx.fillRect(-p.size * 0.5, -p.size * 0.25, p.size, p.size * 0.5);
        } else if (effect === "snow") {
          ctx.beginPath();
          ctx.arc(0, 0, p.size, 0, Math.PI * 2);
          ctx.fill();
        } else if (effect === "hearts") {
          drawHeart(p.size);
        } else {
          drawSparkle(p.size);
        }
        ctx.restore();
      }

      if (elapsed < DURATION_MS) {
        frameId = window.requestAnimationFrame(step);
      } else {
        ctx.clearRect(0, 0, width, height);
        onCompleteRef.current?.();
      }
    };

    frameId = window.requestAnimationFrame(step);

    return () => {
      window.cancelAnimationFrame(frameId);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    };
  }, [effect, icon, triggerKey]);

  if (!effect || triggerKey <= 0) return null;

  return (
    <canvas
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-[75] size-full"
      ref={canvasRef}
    />
  );
}
