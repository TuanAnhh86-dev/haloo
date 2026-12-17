"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { LocalizedText } from "@/components/common/localized-text";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";

type Particle = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  phase: number;
  speed: number;
  radius: number;
};

function createParticles(width: number, height: number): Particle[] {
  const area = Math.max(1, width * height);
  const count = Math.max(18, Math.min(180, Math.round(area / 48)));
  return Array.from({ length: count }, (_, idx) => {
    const seedA = Math.sin(idx * 12.9898 + 1.23) * 43758.5453;
    const seedB = Math.sin(idx * 78.233 + 4.56) * 43758.5453;
    const rA = seedA - Math.floor(seedA);
    const rB = seedB - Math.floor(seedB);
    return {
      x: rA * width,
      y: rB * height,
      vx: (rA - 0.5) * 0.24,
      vy: (rB - 0.5) * 0.24 - 0.04,
      phase: rA * Math.PI * 2,
      speed: 0.0022 + (idx % 7) * 0.00045,
      radius: 0.85 + (idx % 3) * 0.35,
    };
  });
}

function SpoilerParticlesCanvas({ forceWhite = false }: { forceWhite?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reduceMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let width = Math.max(1, canvas.clientWidth);
    let height = Math.max(1, canvas.clientHeight);
    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    let particles = createParticles(width, height);

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const nextWidth = Math.max(1, Math.round(rect.width));
      const nextHeight = Math.max(1, Math.round(rect.height));
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (nextWidth !== width || nextHeight !== height) {
        width = nextWidth;
        height = nextHeight;
        particles = createParticles(width, height);
      }
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
    };

    resize();

    const observer =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    observer?.observe(canvas);

    let rafId = 0;
    let lastDraw = 0;

    const draw = (now: number, advance: boolean) => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const baseColor = forceWhite
        ? "rgb(255, 255, 255)"
        : getComputedStyle(canvas).color || "rgb(255, 255, 255)";
      ctx.fillStyle = baseColor;

      for (const p of particles) {
        if (advance) {
          p.x += p.vx;
          p.y += p.vy;
          if (p.x < 0) p.x += width;
          else if (p.x > width) p.x -= width;
          if (p.y < 0) p.y += height;
          else if (p.y > height) p.y -= height;
        }
        const twinkle = 0.5 + 0.5 * Math.sin(now * p.speed + p.phase);
        ctx.globalAlpha = 0.24 + twinkle * 0.68;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };

    draw(performance.now(), false);

    if (!reduceMotion) {
      const tick = (now: number) => {
        if (now - lastDraw >= 34) {
          lastDraw = now;
          draw(now, true);
        }
        rafId = window.requestAnimationFrame(tick);
      };
      rafId = window.requestAnimationFrame(tick);
    }

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      observer?.disconnect();
    };
  }, [forceWhite]);

  return (
    <canvas
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full"
      ref={canvasRef}
    />
  );
}

export function SpoilerShield({
  isSpoiler,
  initialRevealed = false,
  onReveal,
  variant = "bubble",
  children,
}: {
  isSpoiler?: boolean;
  initialRevealed?: boolean;
  onReveal?: () => void;
  variant?: "bubble" | "media";
  children: ReactNode;
}) {
  const [localRevealed, setLocalRevealed] = useState(false);

  if (!isSpoiler) {
    return <>{children}</>;
  }

  const isRevealed = Boolean(initialRevealed || localRevealed);

  const handleReveal = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (!isRevealed) {
      setLocalRevealed(true);
      onReveal?.();
    }
  };

  if (variant === "bubble") {
    return (
      <div className="relative max-w-full">
        <div
          className={`transition-opacity duration-200 motion-reduce:transition-none ${
            isRevealed ? "opacity-100" : "pointer-events-none select-none opacity-0"
          }`}
        >
          {children}
        </div>

        {!isRevealed ? (
          <button
            aria-label={translateCurrentUiText("Hiện nội dung che mờ (Spoiler)")}
            className="absolute -inset-x-1 -inset-y-0.5 z-10 cursor-pointer overflow-hidden rounded-lg bg-current/[0.06] transition-colors hover:bg-current/[0.11] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            onClick={handleReveal}
            title={translateCurrentUiText("Nhấn để xem")}
            type="button"
          >
            <SpoilerParticlesCanvas />
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div className="relative max-w-full overflow-hidden rounded-[inherit]">
      <div
        className={`transition-[filter,transform] duration-300 motion-reduce:transition-none ${
          isRevealed
            ? "scale-100 blur-none"
            : "pointer-events-none scale-110 select-none blur-2xl"
        }`}
      >
        {children}
      </div>

      {!isRevealed ? (
        <button
          aria-label={translateCurrentUiText("Hiện nội dung che mờ (Spoiler)")}
          className="absolute inset-0 z-10 flex cursor-pointer items-center justify-center bg-black/25 [container-type:inline-size] transition-colors hover:bg-black/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          onClick={handleReveal}
          title={translateCurrentUiText("Nhấn để xem")}
          type="button"
        >
          <SpoilerParticlesCanvas forceWhite />
          <span className="relative z-10 inline-flex items-center justify-center whitespace-nowrap rounded-full border border-white/20 bg-black/45 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur-md">
            <span className="hidden @[104px]:inline">
              <LocalizedText text="Nhấn để xem" />
            </span>
            <span className="@[104px]:hidden">
              <LocalizedText text="Xem" />
            </span>
          </span>
        </button>
      ) : null}
    </div>
  );
}
