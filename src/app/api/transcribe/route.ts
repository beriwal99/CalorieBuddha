import { createRequestSupabase, supabaseConfigured } from "@/lib/supabase";
import { maxVoiceBytes, voiceFileExtension } from "@/lib/voice-diary";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const token = request.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
  if (!token) return Response.json({ error: "Please sign in to use voice input." }, { status: 401 });
  if (!supabaseConfigured) return Response.json({ error: "Account sign-in is unavailable." }, { status: 503 });
  try {
    const client = createRequestSupabase(token);
    const { data, error } = await client.auth.getUser(token);
    if (error || !data.user) return Response.json({ error: "Please sign in again." }, { status: 401 });
  } catch {
    return Response.json({ error: "Unable to verify your account." }, { status: 503 });
  }

  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey) return Response.json({ error: "Voice input is not configured yet." }, { status: 503 });
  if (Number(request.headers.get("content-length")) > maxVoiceBytes + 100_000) {
    return Response.json({ error: "The recording is too large. Try a shorter voice note." }, { status: 413 });
  }

  let audio: FormDataEntryValue | null;
  try {
    audio = (await request.formData()).get("audio");
  } catch {
    return Response.json({ error: "Could not read the recording." }, { status: 400 });
  }
  if (!(audio instanceof File) || !audio.size) return Response.json({ error: "No audio was recorded." }, { status: 400 });
  if (audio.size > maxVoiceBytes) return Response.json({ error: "The recording is too large. Try a shorter voice note." }, { status: 413 });
  const extension = voiceFileExtension(audio.type);
  if (!extension) return Response.json({ error: "This audio format is not supported." }, { status: 415 });

  const form = new FormData();
  form.set("file", audio, `diary.${extension}`);
  form.set("model", process.env.GROQ_TRANSCRIPTION_MODEL?.trim() || "whisper-large-v3-turbo");
  form.set("response_format", "json");
  form.set("temperature", "0");

  try {
    const response = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(45_000)]),
    });
    if (!response.ok) {
      console.warn("[transcribe] Groq request failed", { status: response.status });
      if (response.status === 429) return Response.json({ error: "Voice input has reached its usage limit. Try again later." }, { status: 429 });
      return Response.json({ error: "Could not transcribe the recording. Please try again." }, { status: 502 });
    }
    const data = await response.json();
    const text = typeof data.text === "string" ? data.text.trim() : "";
    if (!text) return Response.json({ error: "No speech was detected. Try recording again." }, { status: 422 });
    return Response.json({ text });
  } catch {
    return Response.json({ error: "Voice transcription could not finish. Please try again." }, { status: 502 });
  }
}
