import type { CallMedia } from "@/lib/call/call-types";

export function buildVoiceAudioConstraints(deviceId?: string | null): MediaTrackConstraints {
  return {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
    channelCount: 1,
    ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
  };
}

export function buildVideoConstraints(
  facingMode: "user" | "environment" = "user",
  deviceId?: string | null,
  exactFacing = false,
): MediaTrackConstraints {
  return {
    width: { ideal: 1920, max: 1920 },
    height: { ideal: 1080, max: 1080 },
    frameRate: { ideal: 30, max: 30 },
    ...(deviceId
      ? { deviceId: { exact: deviceId } }
      : { facingMode: exactFacing ? { exact: facingMode } : { ideal: facingMode } }),
  };
}

/**
 * Safely tunes Opus fmtp lines in SDP to enable in-band FEC (`useinbandfec=1`)
 * and discontinuous transmission (`usedtx=1`) without disturbing any other SDP lines.
 */
export function optimizeOpusSdp(sdp: string): string {
  if (!sdp || !sdp.includes("opus/48000")) return sdp;

  const lineEnding = sdp.includes("\r\n") ? "\r\n" : "\n";
  const lines = sdp.split(/\r?\n/);
  const opusPayloadTypes = new Set<string>();

  for (const line of lines) {
    const rtpmapMatch = /^a=rtpmap:(\d+)\s+opus\/48000(?:\/2)?/i.exec(line);
    if (rtpmapMatch?.[1]) {
      opusPayloadTypes.add(rtpmapMatch[1]);
    }
  }

  if (opusPayloadTypes.size === 0) return sdp;

  const fmtpHandled = new Set<string>();
  const updatedLines = lines.map((line) => {
    const fmtpMatch = /^a=fmtp:(\d+)\s+(.*)$/.exec(line);
    if (!fmtpMatch) return line;
    const pt = fmtpMatch[1];
    if (!opusPayloadTypes.has(pt)) return line;

    fmtpHandled.add(pt);
    let params = fmtpMatch[2].trim();
    if (!/(?:^|;)useinbandfec=/.test(params)) {
      params = params ? `${params};useinbandfec=1` : "useinbandfec=1";
    }
    if (!/(?:^|;)usedtx=/.test(params)) {
      params = params ? `${params};usedtx=1` : "usedtx=1";
    }
    return `a=fmtp:${pt} ${params}`;
  });

  // Insert a=fmtp immediately after a=rtpmap for any Opus payload type lacking an fmtp line.
  const finalLines: string[] = [];
  for (const line of updatedLines) {
    finalLines.push(line);
    const rtpmapMatch = /^a=rtpmap:(\d+)\s+opus\/48000(?:\/2)?/i.exec(line);
    if (rtpmapMatch?.[1] && !fmtpHandled.has(rtpmapMatch[1])) {
      finalLines.push(`a=fmtp:${rtpmapMatch[1]} minptime=10;useinbandfec=1;usedtx=1`);
    }
  }

  const joined = finalLines.join(lineEnding);
  return joined.endsWith(lineEnding) ? joined : `${joined}${lineEnding}`;
}

export function stopMediaStreamTracks(stream: MediaStream | null | undefined): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.enabled = false;
      track.stop();
    } catch {
      // Ignore tracks that are already stopped.
    }
  }
}

export function getCameraErrorMessage(
  err: unknown,
  context: "init" | "enable" | "flip" | "upgrade",
  callType: CallMedia = "video",
): string {
  const name = err instanceof DOMException ? err.name : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    if (context === "init" && callType === "video") {
      return "Không có quyền truy cập camera, đang tiếp tục bằng cuộc gọi thoại.";
    }
    return "Bạn chưa cấp quyền sử dụng camera cho trình duyệt.";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "Camera đang được ứng dụng khác sử dụng.";
  }
  if (context === "flip") {
    return "Thiết bị này chỉ có một camera hoặc không chuyển được camera.";
  }
  if (context === "init" && callType === "video") {
    return "Không tìm thấy hoặc không mở được camera, đang tiếp tục bằng cuộc gọi thoại.";
  }
  return "Không tìm thấy thiết bị camera.";
}

export function getMicErrorMessage(err: unknown): string {
  const name = err instanceof DOMException ? err.name : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return "Bạn chưa cấp quyền micro. Hãy bật quyền micro trong cài đặt trình duyệt rồi thử lại.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "Không tìm thấy micro trên thiết bị của bạn.";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "Micro đang được ứng dụng hoặc tab khác sử dụng.";
  }
  return "Không thể truy cập micro. Hãy kiểm tra thiết bị của bạn.";
}
