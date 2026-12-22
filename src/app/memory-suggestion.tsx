"use client";

import { useState } from "react";
import type { MemorySuggestion, MemoryVersion } from "@/lib/memory";
import { browserUuid } from "@/lib/browser-uuid";
import type { useMemories } from "./use-memories";

export default function MemorySuggestionCard({ suggestion, references, store }: { suggestion: MemorySuggestion; references: MemoryVersion[]; store: ReturnType<typeof useMemories> }) {
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "dismissed">("idle");
  const [error, setError] = useState("");
  const target = store.current.find((memory) => memory.memory_id === suggestion.memory_id);
  const original = references.find((memory) => memory.memory_id === suggestion.memory_id);
  const alreadySaved = store.current.some((memory) => memory.kind === suggestion.kind && memory.content.trim().toLowerCase() === suggestion.content.trim().toLowerCase());
  if (status === "dismissed") return null;
  if (status === "saved" || alreadySaved) return <p className="section-hint" role="status">Saved · {suggestion.name}</p>;

  async function save() {
    if (status !== "idle") return;
    if (suggestion.memory_id && (!target || !original || target.version !== original.version)) {
      setError("This saved item changed since the estimate. Re-estimate to review a new suggestion.");
      return;
    }
    setStatus("saving"); setError("");
    try {
      await store.save({
        memory_id: target?.memory_id ?? browserUuid(), version: (target?.version ?? 0) + 1,
        kind: suggestion.kind, name: suggestion.name, aliases: [...new Set([...(target?.aliases ?? []), ...suggestion.aliases])],
        content: suggestion.content, created_at: new Date().toISOString(),
      });
      setStatus("saved");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save this item."); setStatus("idle");
    }
  }

  return <div className="memory-suggestion">
    <strong>{suggestion.name}</strong>
    <p className="memory-content">{suggestion.content}</p>
    <div className="shake-actions">
      <button className="estimate-button" type="button" disabled={status === "saving"} onClick={save}>{status === "saving" ? "Saving…" : target ? "Save new version" : "Save item"}</button>
      <button className="secondary-button" type="button" disabled={status === "saving"} onClick={() => setStatus("dismissed")}>Dismiss</button>
    </div>
    {error && <p className="save-error" role="alert">{error}</p>}
  </div>;
}
