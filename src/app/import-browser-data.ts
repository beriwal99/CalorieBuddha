import type { SupabaseClient } from "@supabase/supabase-js";
import { combineDiary } from "@/lib/nutrition";
import { browserMemoryVersions, fetchMemoryVersions } from "@/lib/memory-store";
import { browserEstimateHistory } from "./use-estimates";

export async function importBrowserData(client: SupabaseClient, userId: string) {
  const dates = new Set<string>();
  for (let index = 0; index < localStorage.length; index++) {
    const match = localStorage.key(index)?.match(/^caloriebuddha:(?:note|planned|diary|estimate|estimate-history):(\d{4}-\d{2}-\d{2})$/);
    if (match) dates.add(match[1]);
  }
  // Import memory versions before estimate snapshots, so the calculation trigger can link them.
  const memories = browserMemoryVersions();
  let memoryConflicts = 0;
  if (memories.length) {
    const remote = await fetchMemoryVersions(client);
    const divergent = new Set<string>();
    for (const entry of memories) {
      const existing = remote.find((version) => version.memory_id === entry.memory_id && version.version === entry.version);
      if (existing && (existing.content !== entry.content || existing.name !== entry.name || existing.kind !== entry.kind || JSON.stringify(existing.aliases) !== JSON.stringify(entry.aliases))) divergent.add(entry.memory_id);
    }
    memoryConflicts = divergent.size;
    const compatible = memories.filter((entry) => !divergent.has(entry.memory_id));
    if (compatible.length) {
      const { error } = await client.from("memory_versions").upsert(compatible.map((entry) => ({ ...entry, user_id: userId })), { onConflict: "user_id,memory_id,version", ignoreDuplicates: true });
      if (error) throw error;
    }
  }
  let imported = 0;
  let conflicts = 0;
  for (const date of dates) {
    const stored = localStorage.getItem(`caloriebuddha:diary:${date}`);
    const note = stored ?? combineDiary(localStorage.getItem(`caloriebuddha:note:${date}`) ?? "", localStorage.getItem(`caloriebuddha:planned:${date}`) ?? "");
    if (note || stored !== null) {
      const { data, error } = await client.from("diary_entries").upsert({ user_id: userId, entry_date: date, note }, { onConflict: "user_id,entry_date", ignoreDuplicates: true }).select("entry_date");
      if (error) throw error;
      if (data.length) imported++; else conflicts++;
    }
    const histories = browserEstimateHistory(date);
    if (histories.length) {
      const { error } = await client.from("nutrition_estimates").upsert(histories.map((entry) => ({ ...entry, user_id: userId, entry_date: date })), { onConflict: "user_id,estimate_id", ignoreDuplicates: true });
      if (error) throw error;
    }
  }
  return { imported, conflicts, memoryConflicts };
}
