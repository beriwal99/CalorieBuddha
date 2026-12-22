"use client";

import { useEffect, useRef, useState } from "react";
import { useAccount } from "./account";

type Draft = { value: string; revision: number };
type Entry = Draft & { ready: boolean; syncing: boolean; failed: boolean; conflict?: Draft };

export function useCloudDiary(date: string) {
  const account = useAccount();
  const client = account?.client;
  const userId = account?.session.user.id;
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const entriesRef = useRef<Record<string, Entry>>({});
  const pending = useRef(new Set<string>());

  function draftKey(day: string) { return `caloriebuddha:account:${userId}:draft:${day}`; }
  function update(day: string, entry: Entry) {
    entriesRef.current = { ...entriesRef.current, [day]: entry };
    setEntries(entriesRef.current);
  }
  function persistDraft(day: string, draft: Draft | null) {
    try {
      if (draft) localStorage.setItem(draftKey(day), JSON.stringify(draft));
      else localStorage.removeItem(draftKey(day));
    } catch { /* A failed cloud write remains visible in memory. */ }
  }

  async function flush(day: string) {
    if (!client || pending.current.has(day)) return;
    const entry = entriesRef.current[day];
    if (!entry?.ready || entry.conflict) return;
    pending.current.add(day);
    update(day, { ...entry, syncing: true, failed: false });
    try {
      // Coalesce edits while a request is in flight; always send the latest value next.
      while (true) {
        const sent = entriesRef.current[day];
        const { data, error } = await client.rpc("save_diary_entry", { p_date: day, p_note: sent.value, p_revision: sent.revision });
        if (error) throw error;
        if (data === null) {
          const { data: remote, error: readError } = await client.from("diary_entries").select("note,revision").eq("entry_date", day).maybeSingle();
          if (readError) throw readError;
          const latest = entriesRef.current[day];
          if (remote?.note === sent.value) {
            update(day, { ...latest, revision: remote.revision });
            if (latest.value !== sent.value) { persistDraft(day, { value: latest.value, revision: remote.revision }); continue; }
            persistDraft(day, null);
            update(day, { ...latest, revision: remote.revision, syncing: false, failed: false });
            break;
          }
          update(day, { ...entriesRef.current[day], syncing: false, failed: true, conflict: { value: remote?.note ?? "", revision: remote?.revision ?? 0 } });
          break;
        }
        const latest = entriesRef.current[day];
        if (latest.value === sent.value) {
          persistDraft(day, null);
          update(day, { ...latest, revision: data, syncing: false, failed: false });
          break;
        }
        persistDraft(day, { value: latest.value, revision: data });
        update(day, { ...latest, revision: data });
      }
    } catch {
      update(day, { ...entriesRef.current[day], syncing: false, failed: true });
    } finally { pending.current.delete(day); }
  }

  useEffect(() => {
    if (!client || !date || !userId) return;
    let cancelled = false;
    async function load() {
      if (pending.current.has(date)) return;
      try {
        const { data, error } = await client!.from("diary_entries").select("note,revision").eq("entry_date", date).maybeSingle();
        if (cancelled || pending.current.has(date)) return;
        if (error) throw error;
        const remote = { value: data?.note ?? "", revision: data?.revision ?? 0 };
        const previous = entriesRef.current[date];
        let draft: Draft | null = previous?.failed && previous.ready ? { value: previous.value, revision: previous.revision } : null;
        try { const raw = localStorage.getItem(`caloriebuddha:account:${userId}:draft:${date}`); if (raw) draft = JSON.parse(raw); } catch { /* Ignore invalid local cache. */ }
        if (draft && typeof draft.value === "string" && Number.isInteger(draft.revision) && draft.value !== remote.value) {
          const conflict = remote.revision !== draft.revision ? remote : undefined;
          update(date, { ...draft, ready: true, syncing: false, failed: Boolean(conflict), conflict });
          if (!conflict) void flush(date);
        } else {
          persistDraft(date, null);
          update(date, { ...remote, ready: true, syncing: false, failed: false });
        }
      } catch {
        if (!cancelled) update(date, { ...(entriesRef.current[date] ?? { value: "", revision: 0, ready: false }), syncing: false, failed: true });
      }
    }
    void load();
    window.addEventListener("focus", load);
    return () => { cancelled = true; window.removeEventListener("focus", load); };
    // The client/date change is the load boundary; mutable drafts live in refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, date, userId]);

  function save(value: string) {
    const entry = entriesRef.current[date];
    if (!entry?.ready) return false;
    persistDraft(date, { value, revision: entry.revision });
    update(date, { ...entry, value });
    void flush(date);
    return true;
  }

  function resolveConflict(useDraft: boolean) {
    const entry = entriesRef.current[date];
    if (!entry?.conflict) return;
    const next = { value: useDraft ? entry.value : entry.conflict.value, revision: entry.conflict.revision, ready: true, syncing: false, failed: false };
    persistDraft(date, useDraft ? next : null);
    update(date, next);
    if (useDraft) void flush(date);
  }

  const entry = entries[date] ?? { value: "", revision: 0, ready: false, syncing: false, failed: false };
  return { ...entry, save, retry: () => flush(date), resolveConflict };
}
