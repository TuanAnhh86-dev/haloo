import type { NetworkQualityLevel } from "@/lib/call/call-types";

export type PeerStatsSnapshot = {
  packetsReceived: number;
  packetsLost: number;
};

export type PeerNetworkMetrics = {
  quality: NetworkQualityLevel;
  rttMs: number | null;
  jitterMs: number | null;
  packetLossPct: number | null;
  nextSnapshot: PeerStatsSnapshot;
};

export async function samplePeerNetworkMetrics(
  pc: RTCPeerConnection,
  previousSnapshot?: PeerStatsSnapshot,
): Promise<PeerNetworkMetrics> {
  const fallback: PeerNetworkMetrics = {
    quality: "good",
    rttMs: null,
    jitterMs: null,
    packetLossPct: null,
    nextSnapshot: previousSnapshot ?? { packetsReceived: 0, packetsLost: 0 },
  };

  if (pc.connectionState === "closed" || pc.signalingState === "closed") {
    return fallback;
  }

  try {
    const stats = await pc.getStats();
    let rttMs: number | null = null;
    let maxJitterMs: number | null = null;
    let totalReceived = 0;
    let totalLost = 0;

    stats.forEach((report) => {
      if (report.type === "candidate-pair") {
        const pair = report as RTCIceCandidatePairStats;
        if (
          (pair.state === "succeeded" || pair.nominated) &&
          typeof pair.currentRoundTripTime === "number" &&
          Number.isFinite(pair.currentRoundTripTime)
        ) {
          const nextRtt = Math.round(pair.currentRoundTripTime * 1000);
          rttMs = rttMs === null ? nextRtt : Math.min(rttMs, nextRtt);
        }
      } else if (report.type === "inbound-rtp") {
        const inbound = report as RTCInboundRtpStreamStats & { isRemote?: boolean };
        if (inbound.isRemote) return;
        if (typeof inbound.packetsReceived === "number" && inbound.packetsReceived > 0) {
          totalReceived += inbound.packetsReceived;
        }
        if (typeof inbound.packetsLost === "number" && inbound.packetsLost > 0) {
          totalLost += inbound.packetsLost;
        }
        if (typeof inbound.jitter === "number" && Number.isFinite(inbound.jitter)) {
          const jitterMs = Math.round(inbound.jitter * 1000);
          maxJitterMs = maxJitterMs === null ? jitterMs : Math.max(maxJitterMs, jitterMs);
        }
      } else if (report.type === "remote-inbound-rtp") {
        const remoteInbound = report as RTCStats & {
          roundTripTime?: number;
          jitter?: number;
        };
        if (
          typeof remoteInbound.roundTripTime === "number" &&
          Number.isFinite(remoteInbound.roundTripTime)
        ) {
          const nextRtt = Math.round(remoteInbound.roundTripTime * 1000);
          rttMs = rttMs === null ? nextRtt : Math.min(rttMs, nextRtt);
        }
        if (
          typeof remoteInbound.jitter === "number" &&
          Number.isFinite(remoteInbound.jitter)
        ) {
          const jitterMs = Math.round(remoteInbound.jitter * 1000);
          maxJitterMs = maxJitterMs === null ? jitterMs : Math.max(maxJitterMs, jitterMs);
        }
      }
    });

    let packetLossPct: number | null = null;
    if (previousSnapshot) {
      const deltaRecv = Math.max(0, totalReceived - previousSnapshot.packetsReceived);
      const deltaLost = Math.max(0, totalLost - previousSnapshot.packetsLost);
      const deltaTotal = deltaRecv + deltaLost;
      if (deltaTotal > 0) {
        packetLossPct = Math.min(100, Math.round((deltaLost / deltaTotal) * 1000) / 10);
      }
    }

    let quality: NetworkQualityLevel = "good";
    if (
      (packetLossPct !== null && packetLossPct >= 5) ||
      (rttMs !== null && rttMs >= 350) ||
      (maxJitterMs !== null && maxJitterMs >= 60)
    ) {
      quality = "poor";
    } else if (
      (packetLossPct !== null && packetLossPct >= 1.5) ||
      (rttMs !== null && rttMs >= 160) ||
      (maxJitterMs !== null && maxJitterMs >= 30)
    ) {
      quality = "fair";
    }

    return {
      quality,
      rttMs,
      jitterMs: maxJitterMs,
      packetLossPct,
      nextSnapshot: { packetsReceived: totalReceived, packetsLost: totalLost },
    };
  } catch {
    return fallback;
  }
}

export function pickWorstNetworkQuality(levels: NetworkQualityLevel[]): NetworkQualityLevel {
  if (levels.includes("poor")) return "poor";
  if (levels.includes("fair")) return "fair";
  return "good";
}

type StreamAnalyserEntry = {
  streamId: string;
  trackId: string;
  source: MediaStreamAudioSourceNode;
  analyser: AnalyserNode;
  data: Uint8Array<ArrayBuffer>;
};

/**
 * Lightweight Web Audio API analyser that measures RMS voice activity (0..1)
 * across local and remote streams and cleans up its AudioContext completely on dispose.
 */
export class CallAudioLevelMonitor {
  private ctx: AudioContext | null = null;
  private entries = new Map<string, StreamAnalyserEntry>();
  private timerId: number | null = null;
  private disposed = false;

  constructor(private readonly onLevels: (levels: Record<string, number>) => void) {}

  syncStreams(streams: Array<{ key: string; stream: MediaStream | null; enabled: boolean }>): void {
    if (this.disposed || typeof window === "undefined") return;

    const desiredKeys = new Set<string>();
    for (const item of streams) {
      const audioTrack = item.stream?.getAudioTracks().find((track) => track.readyState === "live");
      if (item.stream && audioTrack && item.enabled) {
        desiredKeys.add(item.key);
        const existing = this.entries.get(item.key);
        if (!existing || existing.streamId !== item.stream.id || existing.trackId !== audioTrack.id) {
          this.detachEntry(item.key);
          this.attachEntry(item.key, item.stream, audioTrack.id);
        }
      }
    }

    for (const existingKey of [...this.entries.keys()]) {
      if (!desiredKeys.has(existingKey)) {
        this.detachEntry(existingKey);
      }
    }

    if (this.entries.size > 0 && this.timerId === null) {
      this.timerId = window.setInterval(() => this.sampleLevels(), 130);
    } else if (this.entries.size === 0) {
      this.stopTimer();
      this.onLevels({});
    }
  }

  private ensureContext(): AudioContext | null {
    if (this.disposed) return null;
    if (this.ctx) {
      if (this.ctx.state === "suspended") {
        void this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }
    const AudioContextClass =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return null;
    try {
      this.ctx = new AudioContextClass();
      return this.ctx;
    } catch {
      return null;
    }
  }

  private attachEntry(key: string, stream: MediaStream, trackId: string): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const audioOnlyStream = new MediaStream(stream.getAudioTracks().slice(0, 1));
      const source = ctx.createMediaStreamSource(audioOnlyStream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.65;
      source.connect(analyser);
      const data = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
      this.entries.set(key, {
        streamId: stream.id,
        trackId,
        source,
        analyser,
        data,
      });
    } catch {
      // Ignore unsupported audio track formats cleanly.
    }
  }

  private detachEntry(key: string): void {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    try {
      entry.source.disconnect();
      entry.analyser.disconnect();
    } catch {
      // Ignore disconnected nodes.
    }
  }

  private stopTimer(): void {
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  private sampleLevels(): void {
    if (this.disposed) return;
    const levels: Record<string, number> = {};
    for (const [key, entry] of this.entries.entries()) {
      entry.analyser.getByteTimeDomainData(entry.data);
      let sumSquares = 0;
      for (let i = 0; i < entry.data.length; i += 1) {
        const normalized = (entry.data[i] - 128) / 128;
        sumSquares += normalized * normalized;
      }
      const rms = Math.sqrt(sumSquares / Math.max(1, entry.data.length));
      // Amplify subtle speech RMS cleanly into 0..1 visual meter range with noise floor.
      const scaled = rms < 0.02 ? 0 : Math.min(1, (rms - 0.02) * 5.5);
      levels[key] = Math.round(scaled * 100) / 100;
    }
    this.onLevels(levels);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopTimer();
    for (const key of [...this.entries.keys()]) {
      this.detachEntry(key);
    }
    if (this.ctx) {
      const ctx = this.ctx;
      this.ctx = null;
      void ctx.suspend().catch(() => {});
      void ctx.close().catch(() => {});
    }
  }
}
