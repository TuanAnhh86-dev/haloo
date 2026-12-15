// Web Audio API Ringtone & Audio Tone Synthesizer
// Clean, dependency-free audio generator that works across all modern browsers (Desktop & Mobile).

const activeRingStops = new Set<() => void>();

export function unlockCallAudioPlayback(): void {
  if (typeof window === "undefined") return;
  const AudioContextClass =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextClass) return;

  try {
    const ctx = new AudioContextClass();
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
    }
    const buffer = ctx.createBuffer(1, 1, 22050);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start(0);
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 150);
  } catch {
    // Ignore audio unlock errors on restricted browsers.
  }
}

export function stopAllCallRingtones(): void {
  for (const stop of [...activeRingStops]) {
    try {
      stop();
    } catch {
      // Ignore cleanup errors from already closed contexts.
    }
  }
  activeRingStops.clear();
}

type ActiveToneNode = {
  osc: OscillatorNode;
  gain: GainNode;
};

function createTrackedRingController(
  schedulePulse: (
    ctx: AudioContext,
    trackNode: (node: ActiveToneNode) => void,
  ) => void,
  intervalMs: number,
): () => void {
  if (typeof window === "undefined") return () => {};
  const AudioContextClass =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextClass) return () => {};

  // Guarantee no overlapping or orphaned outgoing/incoming rings can keep playing.
  stopAllCallRingtones();

  let ctx: AudioContext | null = null;
  let timer: number | null = null;
  let isStopped = false;
  const activeNodes = new Set<ActiveToneNode>();

  try {
    ctx = new AudioContextClass();
  } catch {
    return () => {};
  }

  const trackNode = (node: ActiveToneNode) => {
    if (isStopped) {
      try {
        node.osc.stop();
      } catch {
        // ignore
      }
      try {
        node.osc.disconnect();
        node.gain.disconnect();
      } catch {
        // ignore
      }
      return;
    }
    activeNodes.add(node);
    node.osc.onended = () => {
      activeNodes.delete(node);
      try {
        node.osc.disconnect();
        node.gain.disconnect();
      } catch {
        // ignore
      }
    };
  };

  const unlock = () => {
    if (isStopped || !ctx) return;
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
    }
  };
  window.addEventListener("touchstart", unlock, { once: true, passive: true });
  window.addEventListener("pointerdown", unlock, { once: true, passive: true });
  window.addEventListener("click", unlock, { once: true, passive: true });

  const tick = () => {
    if (isStopped || !ctx) return;
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
    }
    if (isStopped || !ctx) return;
    schedulePulse(ctx, trackNode);
  };

  tick();
  timer = window.setInterval(tick, intervalMs);

  const stop = () => {
    if (isStopped) return;
    isStopped = true;
    activeRingStops.delete(stop);

    window.removeEventListener("touchstart", unlock);
    window.removeEventListener("pointerdown", unlock);
    window.removeEventListener("click", unlock);

    if (timer !== null) {
      window.clearInterval(timer);
      timer = null;
    }

    const currentCtx = ctx;
    ctx = null;

    if (currentCtx) {
      const now = currentCtx.currentTime;
      for (const node of [...activeNodes]) {
        try {
          node.gain.gain.cancelScheduledValues(now);
          node.gain.gain.setValueAtTime(0, now);
        } catch {
          // ignore
        }
        try {
          node.osc.stop(now);
        } catch {
          // ignore
        }
        try {
          node.osc.disconnect();
          node.gain.disconnect();
        } catch {
          // ignore
        }
      }
      activeNodes.clear();

      try {
        void currentCtx.suspend().catch(() => {});
        void currentCtx.close().catch(() => {});
      } catch {
        // ignore
      }
    }
  };

  activeRingStops.add(stop);
  return stop;
}

export function startOutgoingRing(): () => void {
  return createTrackedRingController((ctx, trackNode) => {
    try {
      const now = ctx.currentTime;
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const gain = ctx.createGain();

      osc1.type = "sine";
      osc1.frequency.setValueAtTime(440, now);
      osc2.type = "sine";
      osc2.frequency.setValueAtTime(480, now);

      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(0.06, now + 0.05);
      gain.gain.setValueAtTime(0.06, now + 1.4);
      gain.gain.linearRampToValueAtTime(0, now + 1.5);

      osc1.connect(gain);
      osc2.connect(gain);
      gain.connect(ctx.destination);

      trackNode({ osc: osc1, gain });
      trackNode({ osc: osc2, gain });

      osc1.start(now);
      osc2.start(now);
      osc1.stop(now + 1.5);
      osc2.stop(now + 1.5);
    } catch {
      // Ignore audio synthesis errors.
    }
  }, 3500);
}

export function startIncomingRing(): () => void {
  return createTrackedRingController((ctx, trackNode) => {
    try {
      const notes = [
        { freq: 659.25, time: 0.0, dur: 0.2 }, // E5
        { freq: 783.99, time: 0.18, dur: 0.2 }, // G5
        { freq: 987.77, time: 0.36, dur: 0.25 }, // B5
        { freq: 1174.66, time: 0.58, dur: 0.4 }, // D6
      ];

      const now = ctx.currentTime;
      for (const { freq, time, dur } of notes) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now + time);

        gain.gain.setValueAtTime(0, now + time);
        gain.gain.linearRampToValueAtTime(0.1, now + time + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + time + dur);

        osc.connect(gain);
        gain.connect(ctx.destination);

        trackNode({ osc, gain });

        osc.start(now + time);
        osc.stop(now + time + dur);
      }
    } catch {
      // Ignore audio synthesis errors.
    }
  }, 2600);
}
