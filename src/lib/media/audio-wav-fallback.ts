const AUDIO_MIME_BY_EXTENSION: Record<string, string> = {
  m4a: "audio/mp4",
  mp4: "audio/mp4",
  mp3: "audio/mpeg",
  mpga: "audio/mpeg",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/ogg",
  wav: "audio/wav",
  weba: "audio/webm",
  webm: "audio/webm",
};

function matchesAscii(bytes: Uint8Array, offset: number, value: string): boolean {
  if (bytes.length < offset + value.length) return false;
  for (let index = 0; index < value.length; index += 1) {
    if (bytes[offset + index] !== value.charCodeAt(index)) return false;
  }
  return true;
}

export function resolveAudioMimeTypeFromData(
  buffer: ArrayBuffer,
  fileName: string,
  reportedMimeType: string,
): string {
  const bytes = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 16));

  // Prefer the container signature over stored metadata. Older voice notes may
  // have been saved as audio/webm even when the recorder produced an MP4/M4A.
  if (matchesAscii(bytes, 4, "ftyp")) return "audio/mp4";
  if (matchesAscii(bytes, 0, "OggS")) return "audio/ogg";
  if (matchesAscii(bytes, 0, "RIFF") && matchesAscii(bytes, 8, "WAVE")) return "audio/wav";
  if (matchesAscii(bytes, 0, "\u001aE\u00df\u00a3")) return "audio/webm";
  if (matchesAscii(bytes, 0, "ID3") || (bytes[0] === 0xff && (bytes[1] ?? 0) >= 0xe0)) {
    return "audio/mpeg";
  }

  const extension = fileName.split(".").pop()?.toLowerCase() ?? "";
  if (AUDIO_MIME_BY_EXTENSION[extension]) return AUDIO_MIME_BY_EXTENSION[extension];

  const normalizedMime = reportedMimeType.split(";")[0].trim().toLowerCase();
  return normalizedMime.startsWith("audio/") ? normalizedMime : "audio/webm";
}

export function encodeAudioBufferToWavBlob(audioBuffer: AudioBuffer): Blob {
  const numChannels = Math.min(2, Math.max(1, audioBuffer.numberOfChannels));
  const sampleRate = audioBuffer.sampleRate;
  const length = audioBuffer.length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = length * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeString = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i += 1) {
      view.setUint8(offset + i, value.charCodeAt(i));
    }
  };

  writeString(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeString(36, "data");
  view.setUint32(40, dataSize, true);

  const channels: Float32Array[] = [];
  for (let ch = 0; ch < numChannels; ch += 1) {
    channels.push(audioBuffer.getChannelData(ch));
  }

  let offset = 44;
  for (let i = 0; i < length; i += 1) {
    for (let ch = 0; ch < numChannels; ch += 1) {
      const sample = Math.max(-1, Math.min(1, channels[ch][i] ?? 0));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }

  return new Blob([buffer], { type: "audio/wav" });
}
