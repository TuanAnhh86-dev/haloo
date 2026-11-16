// Web Audio API Ringtone & Audio Tone Synthesizer
// Clean, dependency-free audio generator that works across all modern browsers (Desktop & Mobile).

export function startOutgoingRing(): () => void {
  if (typeof window === "undefined") return () => {};
  const AudioContextClass =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextClass) return () => {};

  let ctx: AudioContext | null = null;
  let timer: number | null = null;
  let isStopped = false;

  try {
    ctx = new AudioContextClass();
  } catch {
    return () => {};
  }

  // Mobile browser auto-resume on first user touch
  const unlock = () => {
    if (ctx && ctx.state === "suspended") {
      void ctx.resume();
    }
  };
  window.addEventListener("touchstart", unlock, { once: true, passive: true });
  window.addEventListener("click", unlock, { once: true, passive: true });

  const playPulse = () => {
    if (isStopped || !ctx) return;
    if (ctx.state === "suspended") {
      void ctx.resume();
    }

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

      osc1.start(now);
      osc2.start(now);
      osc1.stop(now + 1.5);
      osc2.stop(now + 1.5);
    } catch {
      // Ignore audio synthesis errors
    }
  };

  playPulse();
  timer = window.setInterval(playPulse, 3500);

  return () => {
    isStopped = true;
    window.removeEventListener("touchstart", unlock);
    window.removeEventListener("click", unlock);
    if (timer) window.clearInterval(timer);
    if (ctx) {
      void ctx.close().catch(() => {});
      ctx = null;
    }
  };
}

export function startIncomingRing(): () => void {
  if (typeof window === "undefined") return () => {};
  const AudioContextClass =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextClass) return () => {};

  let ctx: AudioContext | null = null;
  let timer: number | null = null;
  let isStopped = false;

  try {
    ctx = new AudioContextClass();
  } catch {
    return () => {};
  }

  // Mobile browser auto-resume on first user touch
  const unlock = () => {
    if (ctx && ctx.state === "suspended") {
      void ctx.resume();
    }
  };
  window.addEventListener("touchstart", unlock, { once: true, passive: true });
  window.addEventListener("click", unlock, { once: true, passive: true });

  const playChimes = () => {
    if (isStopped || !ctx) return;
    if (ctx.state === "suspended") {
      void ctx.resume();
    }

    try {
      // Pleasant melodic chime sequence (Messenger style)
      const notes = [
        { freq: 659.25, time: 0.0, dur: 0.2 }, // E5
        { freq: 783.99, time: 0.18, dur: 0.2 }, // G5
        { freq: 987.77, time: 0.36, dur: 0.25 }, // B5
        { freq: 1174.66, time: 0.58, dur: 0.4 }, // D6
      ];

      const now = ctx.currentTime;
      notes.forEach(({ freq, time, dur }) => {
        if (!ctx) return;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now + time);

        gain.gain.setValueAtTime(0, now + time);
        gain.gain.linearRampToValueAtTime(0.1, now + time + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + time + dur);

        osc.connect(gain);
        gain.connect(ctx.destination);

        osc.start(now + time);
        osc.stop(now + time + dur);
      });
    } catch {
      // Ignore audio synthesis errors
    }
  };

  playChimes();
  timer = window.setInterval(playChimes, 2600);

  return () => {
    isStopped = true;
    window.removeEventListener("touchstart", unlock);
    window.removeEventListener("click", unlock);
    if (timer) window.clearInterval(timer);
    if (ctx) {
      void ctx.close().catch(() => {});
      ctx = null;
    }
  };
}
