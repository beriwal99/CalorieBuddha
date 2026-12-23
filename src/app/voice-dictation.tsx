"use client";

import { useEffect, useRef, useState } from "react";
import { maxVoiceBytes, maxVoiceDurationMs, voiceFileExtension, voiceMimeTypes, type VoiceAnchor } from "@/lib/voice-diary";
import { useAccount } from "./account";

type Phase = "idle" | "requesting" | "recording" | "transcribing" | "retry";
type VoiceJob = {
  anchor: VoiceAnchor;
  controller: AbortController;
  stream?: MediaStream;
  recorder?: MediaRecorder;
  timer?: number;
  audio?: Blob;
};

function releaseJob(job: VoiceJob) {
  job.controller.abort();
  window.clearTimeout(job.timer);
  if (job.recorder && job.recorder.state !== "inactive") job.recorder.stop();
  job.stream?.getTracks().forEach((track) => track.stop());
}

export default function VoiceDictation({ ready, captureAnchor, onTranscript }: {
  ready: boolean;
  captureAnchor: () => VoiceAnchor;
  onTranscript: (text: string, anchor: VoiceAnchor) => boolean;
}) {
  const account = useAccount();
  const currentJob = useRef<VoiceJob | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => () => {
    const job = currentJob.current;
    currentJob.current = null;
    if (job) releaseJob(job);
  }, []);

  function finish(job: VoiceJob) {
    if (currentJob.current !== job) return;
    currentJob.current = null;
    releaseJob(job);
    setPhase("idle");
  }

  function cancel() {
    const job = currentJob.current;
    if (job) finish(job);
    setError("");
    setMessage("");
  }

  async function transcribe(job: VoiceJob) {
    if (currentJob.current !== job || !account || !job.audio) return;
    setPhase("transcribing");
    setError("");
    try {
      const { data, error: sessionError } = await account.client.auth.getSession();
      if (currentJob.current !== job) return;
      if (sessionError || !data.session || data.session.user.id !== account.session.user.id) {
        throw new Error("Please sign in again before using voice input.");
      }
      const extension = voiceFileExtension(job.audio.type);
      const form = new FormData();
      form.set("audio", job.audio, `diary.${extension}`);
      const response = await fetch("/api/transcribe", {
        method: "POST",
        headers: { Authorization: `Bearer ${data.session.access_token}` },
        body: form,
        signal: job.controller.signal,
      });
      const result = await response.json().catch(() => null);
      if (currentJob.current !== job) return;
      if (!response.ok || typeof result?.text !== "string" || !result.text.trim()) {
        throw new Error(result?.error || "Could not transcribe the recording. Please try again.");
      }
      if (!onTranscript(result.text, job.anchor)) throw new Error("The diary is unavailable. Try again when it has loaded.");
      finish(job);
      setMessage("Voice note added.");
    } catch (failure) {
      if (currentJob.current !== job) return;
      setError(failure instanceof Error ? failure.message : "Could not transcribe the recording.");
      setPhase("retry");
    }
  }

  async function start() {
    if (!ready || !account || currentJob.current) return;
    setMessage("");
    setError("");
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Microphone recording is unavailable in this browser. You can still use keyboard dictation.");
      return;
    }

    const job: VoiceJob = { anchor: captureAnchor(), controller: new AbortController() };
    currentJob.current = job;
    setPhase("requesting");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (currentJob.current !== job) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      job.stream = stream;
      const mimeType = voiceMimeTypes.find((type) => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 48_000 });
      job.recorder = recorder;
      const chunks: Blob[] = [];
      let bytes = 0;
      recorder.ondataavailable = (event) => {
        if (!event.data.size) return;
        chunks.push(event.data);
        bytes += event.data.size;
        if (bytes > maxVoiceBytes && recorder.state !== "inactive") recorder.stop();
      };
      recorder.onerror = () => {
        if (currentJob.current !== job) return;
        finish(job);
        setError("Microphone recording stopped unexpectedly. Please try again.");
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        window.clearTimeout(job.timer);
        if (currentJob.current !== job) return;
        const audio = new Blob(chunks, { type: recorder.mimeType || chunks[0]?.type });
        if (!audio.size || audio.size > maxVoiceBytes || !voiceFileExtension(audio.type)) {
          finish(job);
          setError("The recording is empty, too large or unsupported. Try a shorter recording.");
          return;
        }
        job.audio = audio;
        void transcribe(job);
      };
      recorder.start(1000);
      job.timer = window.setTimeout(() => {
        if (recorder.state !== "inactive") recorder.stop();
      }, maxVoiceDurationMs);
      setPhase("recording");
    } catch (failure) {
      if (currentJob.current !== job) return;
      finish(job);
      setError(failure instanceof DOMException && failure.name === "NotAllowedError"
        ? "Microphone access was denied. Allow it in your browser to record a voice note."
        : "Could not start the microphone. Check access and try again.");
    }
  }

  function activate() {
    if (phase === "recording") {
      const recorder = currentJob.current?.recorder;
      if (recorder?.state === "recording") recorder.stop();
    } else if (phase === "retry" && currentJob.current) {
      void transcribe(currentJob.current);
    } else {
      void start();
    }
  }

  if (!account) return null;
  const label = phase === "requesting" ? "Opening microphone…" : phase === "recording" ? "Stop recording" : phase === "transcribing" ? "Transcribing…" : phase === "retry" ? "Retry transcription" : "Voice note";
  return (
    <div className="voice-dictation">
      <div className="voice-actions">
        <button type="button" className={`secondary-button voice-button${phase === "recording" ? " is-recording" : ""}`} onClick={activate} disabled={!ready || phase === "requesting" || phase === "transcribing"}>
          {phase === "recording" ? <span className="voice-stop" aria-hidden="true" /> : <svg aria-hidden="true" width="17" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="2" width="6" height="13" rx="3" /><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-4 0h8" /></svg>}
          {label}
        </button>
        {phase !== "idle" && <button type="button" className="quiet-button" onClick={cancel}>Cancel</button>}
      </div>
      {phase === "recording" && <p className="voice-status" role="status">Recording · up to 90 seconds</p>}
      {message && <p className="voice-status" role="status">{message}</p>}
      {error && <p className="save-error" role="alert">{error}</p>}
    </div>
  );
}
