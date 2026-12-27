"use client";

import { useEffect, useState } from "react";
import { readSavedEstimate, type DatedEstimateRecord, type EstimateRecord, type SavedEstimate } from "@/lib/nutrition";
import { historicalRecordLimit } from "@/lib/estimate-reuse";
import { browserUuid } from "@/lib/browser-uuid";
import { useAccount } from "./account";

export function browserEstimateHistory(date: string): EstimateRecord[] {
  try {
    const raw = localStorage.getItem(`caloriebuddha:estimate-history:${date}`);
    if (raw) {
      const records: EstimateRecord[] = JSON.parse(raw);
      if (Array.isArray(records)) return records.filter((item) => readSavedEstimate(JSON.stringify(item.payload)));
    }
    const old = readSavedEstimate(localStorage.getItem(`caloriebuddha:estimate:${date}`) ?? "");
    return old ? [{ estimate_id: `legacy:${date}`, created_at: `${date}T00:00:00.000Z`, payload: old }] : [];
  } catch { return []; }
}

export function browserHistoricalEstimates(date: string): DatedEstimateRecord[] {
  try {
    const dates = new Set<string>();
    for (let index = 0; index < localStorage.length; index++) {
      const match = localStorage.key(index)?.match(/^caloriebuddha:estimate(?:-history)?:(\d{4}-\d{2}-\d{2})$/);
      if (match && match[1] < date) dates.add(match[1]);
    }
    const records: DatedEstimateRecord[] = [];
    let length = 0;
    for (const day of [...dates].sort().reverse().slice(0, historicalRecordLimit)) {
      const record = browserEstimateHistory(day)[0];
      if (!record) continue;
      const dated = { ...record, entry_date: day };
      const size = JSON.stringify(dated).length;
      if (length + size > 240_000) continue;
      records.push(dated);
      length += size;
    }
    return records;
  } catch { return []; }
}

export function useEstimates(date: string) {
  const account = useAccount();
  const client = account?.client;
  const userId = account?.session.user.id;
  const [records, setRecords] = useState<EstimateRecord[]>([]);
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        let data: EstimateRecord[];
        if (client) {
          const result = await client.from("nutrition_estimates").select("estimate_id,created_at,payload").eq("entry_date", date).order("created_at", { ascending: false }).order("estimate_id", { ascending: false });
          if (result.error) throw result.error;
          data = result.data.filter((item) => readSavedEstimate(JSON.stringify(item.payload)));
        } else data = browserEstimateHistory(date);
        if (!cancelled) { setRecords(data); setLoaded(true); setError(""); }
      } catch { if (!cancelled) { setError("Could not load estimate history."); setLoaded(true); } }
    }
    void load();
    window.addEventListener("focus", load);
    return () => { cancelled = true; window.removeEventListener("focus", load); };
  }, [client, userId, date]);

  function append(record: EstimateRecord) {
    if (!client) {
      localStorage.setItem(`caloriebuddha:estimate-history:${date}`, JSON.stringify([record, ...browserEstimateHistory(date)]));
    }
    setError("");
    setRecords((previous) => [record, ...previous.filter((entry) => entry.estimate_id !== record.estimate_id)]);
  }

  function save(payload: SavedEstimate, cloudId?: string, cloudTime?: string) {
    try {
      append({ estimate_id: cloudId ?? browserUuid(), created_at: cloudTime ?? new Date().toISOString(), payload });
    } catch { setError("This estimate could not be saved in your browser."); }
  }

  async function clear(payload: SavedEstimate) {
    const record: EstimateRecord = { estimate_id: browserUuid(), created_at: new Date().toISOString(), payload };
    if (client) {
      const { data, error } = await client.from("nutrition_estimates")
        .insert({ user_id: userId, entry_date: date, estimate_id: record.estimate_id, payload })
        .select("created_at").single();
      if (error) throw error;
      record.created_at = data.created_at;
    }
    append(record);
  }

  return { records, ready: loaded, error, save, clear };
}
