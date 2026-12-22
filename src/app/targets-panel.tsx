"use client";

import { useState, type FormEvent } from "react";
import { isDailyTargets, targetFields, type DailyTargets } from "@/lib/nutrition-targets";
import type { useTargets } from "./use-targets";

const labels = { calories: "Calories (kcal)", protein: "Protein (g)", carbs: "Carbohydrates (g)", fat: "Fat (g)" };

function TargetsForm({ targets, onSave }: { targets: DailyTargets; onSave: (next: DailyTargets) => Promise<void> }) {
  const [enabled, setEnabled] = useState(targets.enabled);
  const [values, setValues] = useState({ calories: targets.calories?.toString() ?? "", protein: targets.protein?.toString() ?? "", carbs: targets.carbs?.toString() ?? "", fat: targets.fat?.toString() ?? "" });
  const [busy, setBusy] = useState(false);
  const number = (field: keyof typeof values) => values[field].trim() ? Number(values[field]) : null;
  const next = { enabled, calories: number("calories"), protein: number("protein"), carbs: number("carbs"), fat: number("fat") };
  const valid = isDailyTargets(next);
  const changed = enabled !== targets.enabled || targetFields.some((field) => next[field] !== targets[field]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!valid || busy || !changed) return;
    setBusy(true);
    try { await onSave(next); } finally { setBusy(false); }
  }

  return <form className="targets-form" onSubmit={submit}>
    <label className="target-toggle"><input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} disabled={busy} /> <span>Enable daily targets</span></label>
    {enabled && <>
      <p className="section-hint">Set whichever targets you want. Leave the others blank.</p>
      <div className="target-inputs">{targetFields.map((field) => <label key={field}>{labels[field]}<input type="number" min="0" step="any" inputMode="decimal" value={values[field]} placeholder="Optional" disabled={busy} onChange={(event) => setValues((current) => ({ ...current, [field]: event.target.value }))} /></label>)}</div>
      {!valid && <p className="section-hint">Enter at least one positive target. Leave any unused targets blank.</p>}
    </>}
    <button type="submit" className="estimate-button" disabled={busy || !valid || !changed}>{busy ? "Saving…" : "Save targets"}</button>
  </form>;
}

export default function TargetsPanel({ store }: { store: ReturnType<typeof useTargets> }) {
  const [message, setMessage] = useState("");
  const [saveError, setSaveError] = useState("");

  async function save(next: DailyTargets) {
    setMessage(""); setSaveError("");
    try {
      await store.save(next);
      setMessage(next.enabled ? "Targets saved." : "Targets turned off.");
    } catch (error) { setSaveError(error instanceof Error ? error.message : "Could not save your targets."); }
  }

  return <section className="reference-card targets-card">
    <details>
      <summary>Daily targets <span className="target-setting-status">{store.targets ? store.targets.enabled ? "On" : "Off" : ""}</span></summary>
      {store.error && <p className="save-error" role="alert">{store.error}</p>}
      {!store.targets && !store.error && <p className="section-hint">Loading targets…</p>}
      {store.targets && <TargetsForm key={JSON.stringify(store.targets)} targets={store.targets} onSave={save} />}
      {message && <p className="section-hint" role="status">{message}</p>}
      {saveError && <p className="save-error" role="alert">{saveError}</p>}
    </details>
  </section>;
}
