"use client";

import { useEffect, useState } from "react";
import { browserMemoryVersions, fetchMemoryVersions, localMemoryKey } from "@/lib/memory-store";
import { latestMemories, type MemoryVersion } from "@/lib/memory";
import { useAccount } from "./account";

export function useMemories() {
  const account = useAccount();
  const client = account?.client;
  const userId = account?.session.user.id;
  const [versions, setVersions] = useState<MemoryVersion[] | null>(null);
  const [error, setError] = useState("");

  async function reload() {
    const data = client ? await fetchMemoryVersions(client) : browserMemoryVersions();
    setVersions(data);
    setError("");
  }

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const data = client ? await fetchMemoryVersions(client) : browserMemoryVersions();
        if (!cancelled) setVersions(data);
      } catch { if (!cancelled) setError("Could not load saved items. Reopen the app or retry."); }
    };
    void load();
    window.addEventListener("focus", load);
    return () => { cancelled = true; window.removeEventListener("focus", load); };
  }, [client, userId]);

  async function save(memory: MemoryVersion) {
    if (!versions) throw new Error("Saved items are still loading.");
    if (client && userId) {
      const { error } = await client.from("memory_versions").insert({ ...memory, user_id: userId });
      if (error) throw new Error("Could not save this version. Refresh saved items and try again.");
      setVersions((previous) => [...(previous ?? []), memory]);
    } else {
      const latest = browserMemoryVersions();
      if (latest.some((entry) => entry.memory_id === memory.memory_id && entry.version === memory.version)) throw new Error("This saved item has changed. Refresh and try again.");
      const updated = [...latest, memory];
      localStorage.setItem(localMemoryKey, JSON.stringify(updated));
      setVersions(updated);
    }
  }

  return { versions: versions ?? [], current: latestMemories(versions ?? []), ready: versions !== null, error, save, reload };
}
