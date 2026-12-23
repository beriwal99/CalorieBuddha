export const maxVoiceBytes = 4_000_000;
export const maxVoiceDurationMs = 90_000;

export const voiceMimeTypes = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"];

const audioExtensions: Record<string, string> = {
  "audio/webm": "webm",
  "audio/mp4": "m4a",
  "audio/m4a": "m4a",
  "audio/x-m4a": "m4a",
  "audio/ogg": "ogg",
  "audio/wav": "wav",
  "audio/mpeg": "mp3",
};

export function voiceFileExtension(mimeType: string) {
  const type = mimeType.split(";")[0].toLowerCase();
  return Object.hasOwn(audioExtensions, type) ? audioExtensions[type] : undefined;
}

export type VoiceAnchor = { note: string; offset: number | null };

export function insertVoiceTranscript(note: string, transcript: string, anchor: VoiceAnchor) {
  const text = transcript.trim();
  const offset = note === anchor.note && anchor.offset !== null
    ? Math.min(note.length, Math.max(0, anchor.offset))
    : null;
  const before = note.slice(0, offset ?? note.length);
  const after = note.slice(offset ?? note.length);
  const prefix = before && !/\s$/.test(before) ? offset === null ? "\n" : " " : "";
  const suffix = after && !/^[\s.,;:!?)]/.test(after) ? " " : "";
  const inserted = before + prefix + text;
  return { note: inserted + suffix + after, caret: inserted.length };
}
