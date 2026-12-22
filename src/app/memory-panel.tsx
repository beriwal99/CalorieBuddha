"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { memoryName, type MemoryKind, type MemoryVersion } from "@/lib/memory";
import { browserUuid } from "@/lib/browser-uuid";
import type { useMemories } from "./use-memories";

const kindNames = { meal: "Saved meal", label: "Nutrition label", measurement: "Personal measurement" };

export default function MemoryPanel({ store, addMeal, diaryReady }: { store: ReturnType<typeof useMemories>; addMeal: (memory: MemoryVersion, status: "eaten" | "planned") => void; diaryReady: boolean }) {
  const [kind, setKind] = useState<MemoryKind>("meal");
  const [name, setName] = useState("");
  const [aliases, setAliases] = useState("");
  const [content, setContent] = useState("");
  const [editing, setEditing] = useState<MemoryVersion | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const form = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (expanded && editing) form.current?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", block: "start" });
  }, [expanded, editing]);

  function edit(memory: MemoryVersion) {
    setEditing(memory); setKind(memory.kind); setName(memory.name); setAliases(memory.aliases.join(", ")); setContent(memory.content); setExpanded(true); setMessage("");
  }
  function reset() { setEditing(null); setName(""); setAliases(""); setContent(""); setExpanded(false); }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!content.trim() || busy) return;
    setBusy(true); setMessage("");
    const memory: MemoryVersion = {
      memory_id: editing?.memory_id ?? browserUuid(), version: (editing?.version ?? 0) + 1,
      kind, name: name.trim(), aliases: aliases.split(/[,\n]/).map((alias) => alias.trim()).filter(Boolean), content,
      created_at: new Date().toISOString(),
    };
    try { await store.save(memory); reset(); setMessage("Item saved."); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Could not save this item."); }
    finally { setBusy(false); }
  }

  return (
    <section className="reference-card memory-card" aria-labelledby="memory-title">
      <div className="section-heading"><h2 id="memory-title">Saved items</h2><button type="button" className="secondary-button" onClick={() => { reset(); setExpanded(true); }}>+ Add</button></div>
      {!store.ready && <p className="section-hint">Loading saved items…</p>}
      {store.error && <p className="save-error" role="alert">{store.error}</p>}
      {store.ready && !store.current.length && <p className="section-hint">Save a usual meal, a nutrition label or a personal portion in your own words.</p>}
      {expanded && <form ref={form} className="memory-form" onSubmit={submit}>
        <label htmlFor="memory-type">Type</label><select id="memory-type" value={kind} onChange={(event) => setKind(event.target.value as MemoryKind)}><option value="meal">Saved meal</option><option value="label">Nutrition label</option><option value="measurement">Personal measurement</option></select>
        <label htmlFor="memory-name">Name (optional)</label><input id="memory-name" value={name} maxLength={200} onChange={(event) => setName(event.target.value)} placeholder={content.trim() ? memoryName({ name: "", content }) : "e.g. Homemade Handvo recipe"} />
        <label htmlFor="memory-content">What would you like to save?</label><textarea id="memory-content" rows={4} maxLength={12000} required value={content} onChange={(event) => setContent(event.target.value)} placeholder="My large katori holds approximately 250 g of Amul curd." />
        <details className="reference-details"><summary>Other names (optional)</summary><label htmlFor="memory-aliases">Other names, separated by commas</label><input id="memory-aliases" value={aliases} onChange={(event) => setAliases(event.target.value)} placeholder="Handvi, handvo" /></details>
        <div className="shake-actions"><button type="submit" className="estimate-button" disabled={busy || !store.ready || !content.trim()}>{busy ? "Saving…" : editing ? "Save new version" : "Save item"}</button><button type="button" className="secondary-button" onClick={reset}>Cancel</button></div>
      </form>}
      {message && <p className="section-hint" role="status">{message}</p>}
      <div className="memory-list">{store.current.map((memory) => {
        const earlier = store.versions.filter((entry) => entry.memory_id === memory.memory_id && entry.version < memory.version).sort((a, b) => b.version - a.version);
        return <details className="memory-entry" key={memory.memory_id}>
          <summary><span className="memory-entry-title">{memoryName(memory)}</span><span className="memory-entry-meta">{kindNames[memory.kind]} · v{memory.version}</span></summary>
          <div className="memory-entry-body">
            <p className="memory-content">{memory.content}</p>
            <div className="memory-entry-actions">
              {memory.kind === "meal" && <><button type="button" className="secondary-button" disabled={!diaryReady} onClick={() => addMeal(memory, "eaten")}>+ Eaten</button><button type="button" className="secondary-button" disabled={!diaryReady} onClick={() => addMeal(memory, "planned")}>+ Planned</button></>}
              <button type="button" className="quiet-button memory-edit" aria-label={`Edit ${memoryName(memory)}`} onClick={() => edit(memory)}>Edit</button>
            </div>
            {earlier.length > 0 && <details className="memory-versions"><summary>Earlier versions ({earlier.length})</summary>{earlier.map((entry) => <div className="memory-version" key={entry.version}><strong>v{entry.version} · {memoryName(entry)}</strong><p className="memory-content">{entry.content}</p></div>)}</details>}
          </div>
        </details>;
      })}</div>
    </section>
  );
}
