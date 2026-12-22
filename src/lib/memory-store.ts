import type { SupabaseClient } from "@supabase/supabase-js";
import { defaultShake } from "./nutrition";
import { isMemoryVersion, legacyLabelId, usualShakeId, type MemoryVersion } from "./memory";

const created_at = "2026-12-19T00:00:00.000Z";
export const localMemoryKey = "caloriebuddha:memory-versions";

export function legacyMemories(shake: string, labels: string): MemoryVersion[] {
  const versions: MemoryVersion[] = shake.trim() ? [{ memory_id: usualShakeId, version: 1, kind: "meal", name: "My usual shake", aliases: ["usual shake", "my shake", "protein shake"], content: shake, created_at }] : [];
  labels.split(/\n\s*\n/).filter((label) => label.trim()).forEach((label, index) => versions.push({ memory_id: index === 0 ? legacyLabelId : `${legacyLabelId.slice(0, -8)}${(index + 1).toString(16).padStart(8, "0")}`, version: 1, kind: "label", name: "", aliases: [], content: label, created_at }));
  return versions;
}

export function browserMemoryVersions(): MemoryVersion[] {
  try {
    const raw = localStorage.getItem(localMemoryKey);
    if (raw !== null) {
      const values: unknown = JSON.parse(raw);
      if (Array.isArray(values) && values.every(isMemoryVersion)) return values;
    }
    const shake = localStorage.getItem("caloriebuddha:usual-shake") ?? defaultShake;
    const labels = localStorage.getItem("caloriebuddha:product-labels") ?? "";
    return legacyMemories(shake, labels);
  } catch { return []; }
}

export async function fetchMemoryVersions(client: SupabaseClient, currentOnly = false) {
  const versions: MemoryVersion[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await client.from(currentOnly ? "current_memory_versions" : "memory_versions").select("memory_id,version,kind,name,aliases,content,created_at")
      .order("memory_id").order("version").range(offset, offset + 499);
    if (error) throw error;
    if (!data.every(isMemoryVersion)) throw new Error("Invalid saved item data.");
    versions.push(...data);
    if (data.length < 500) return versions;
  }
}
