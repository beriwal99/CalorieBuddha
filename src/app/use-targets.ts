"use client";

import { useEffect, useRef, useState } from "react";
import { emptyTargets, isDailyTargets, type DailyTargets } from "@/lib/nutrition-targets";
import { useAccount } from "./account";

export function useTargets() {
  const account = useAccount();
  const client = account?.client;
  const userId = account?.session.user.id;
  const [targets, setTargets] = useState<DailyTargets | null>(null);
  const [error, setError] = useState("");
  const requestVersion = useRef(0);
  const saving = useRef(false);

  useEffect(() => {
    if (!client || !userId) return;
    let cancelled = false;
    async function load() {
      if (saving.current) return;
      const version = ++requestVersion.current;
      try {
        const { data, error } = await client!.from("daily_nutrition_targets").select("enabled,calories,protein,carbs,fat").eq("user_id", userId!).maybeSingle();
        if (error) throw error;
        const next = data ?? emptyTargets;
        if (!isDailyTargets(next)) throw new Error("Invalid targets.");
        if (!cancelled && version === requestVersion.current) { setTargets(next); setError(""); }
      } catch {
        if (!cancelled && version === requestVersion.current) setError("Could not load your targets. Refresh the page and try again.");
      }
    }
    void load();
    window.addEventListener("focus", load);
    return () => { cancelled = true; window.removeEventListener("focus", load); };
  }, [client, userId]);

  async function save(next: DailyTargets) {
    if (!client || !userId || !targets || saving.current || !isDailyTargets(next)) throw new Error("Could not save your targets.");
    saving.current = true;
    ++requestVersion.current;
    try {
      const { data, error } = await client.from("daily_nutrition_targets").upsert({ user_id: userId, ...next }, { onConflict: "user_id" }).select("enabled,calories,protein,carbs,fat").single();
      if (error || !isDailyTargets(data)) throw new Error("Could not save your targets. Please try again.");
      setTargets(data);
      setError("");
    } finally { saving.current = false; }
  }

  return { targets, error, save };
}
