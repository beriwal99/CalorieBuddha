"use client";

import { useEffect, useState } from "react";
import { readSavedEstimate, sumNutrition, type Nutrients, type SavedEstimate } from "@/lib/nutrition";
import { targetFields, type DailyTargets } from "@/lib/nutrition-targets";
import { useAccount } from "./account";
import { browserEstimateHistory } from "./use-estimates";

type WeekDay = { date: string; totals: Nutrients | null; partial: boolean };

function eatenDay(date: string, saved: SavedEstimate | null): WeekDay {
  const eaten = saved?.estimate.items.filter((item) => item.status === "eaten" || item.status === "unclear") ?? [];
  const { totals, missing, count } = sumNutrition(eaten);
  return { date, totals: count > missing ? totals : null, partial: missing > 0 };
}

const labels = { calories: "Calories", protein: "Protein", carbs: "Carbs", fat: "Fat" };
const displayDate = (date: string) => new Date(`${date}T12:00:00`);

export default function WeekPanel({ dates, targets }: { dates: string[]; targets?: DailyTargets }) {
  const account = useAccount();
  const client = account?.client;
  const userId = account?.session.user.id;
  const [days, setDays] = useState<WeekDay[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    let sequence = 0;
    async function load() {
      const version = ++sequence;
      try {
        let result: WeekDay[];
        if (client && userId && dates.length) {
          const { data, error } = await client.rpc("latest_week_estimates", { p_end_date: dates[dates.length - 1] });
          if (error || !Array.isArray(data)) throw error ?? new Error("Invalid weekly estimates.");
          const byDate = new Map<string, unknown>(data.map((row) => [row.entry_date, row.payload]));
          result = dates.map((date) => eatenDay(date, byDate.has(date) ? readSavedEstimate(JSON.stringify(byDate.get(date))) : null));
        } else {
          result = dates.map((date) => eatenDay(date, browserEstimateHistory(date)[0]?.payload ?? null));
        }
        if (!cancelled && version === sequence) { setDays(result); setError(""); }
      } catch {
        if (!cancelled && version === sequence) setError("Could not load your week. Refresh and try again.");
      }
    }
    // Skip the initial request if the effect is immediately cleaned up during development.
    queueMicrotask(() => { if (!cancelled) void load(); });
    window.addEventListener("focus", load);
    return () => { cancelled = true; window.removeEventListener("focus", load); };
  }, [dates, client, userId]);

  const counted = days?.filter((day) => day.totals !== null) ?? [];
  const average = (field: keyof Nutrients) => counted.length ? Math.round(counted.reduce((sum, day) => sum + day.totals![field], 0) / counted.length).toLocaleString() : "—";
  const calorieTarget = targets?.enabled ? targets.calories : null;
  const maximum = Math.max(1, calorieTarget ?? 0, ...counted.map((day) => day.totals!.calories));
  const dateRange = dates.length ? `${displayDate(dates[0]).toLocaleDateString(undefined, { month: "short", day: "numeric" })} – ${displayDate(dates[dates.length - 1]).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}` : "";

  return <div className="week-screen">
    <section className="reference-card week-card" aria-labelledby="week-title">
      <div className="section-heading"><h2 id="week-title">Last 7 days</h2><span className="week-date-range">{dateRange}</span></div>
      {error && <p className="save-error" role="alert">{error}</p>}
      {!days && !error && <p className="section-hint">Loading your week…</p>}
      {days && <>
        <p className="section-hint">Daily eaten averages · {counted.length} of {dates.length} days counted</p>
        <div className="week-averages">{targetFields.map((field) => <div key={field}><span>{labels[field]}</span><strong>{average(field)} <small>{field === "calories" ? "kcal" : "g"}</small></strong></div>)}</div>
        <div className="week-chart-heading"><h3>Daily calories eaten</h3>{calorieTarget !== null && calorieTarget !== undefined && <span className="week-target-label">Target {calorieTarget.toLocaleString()} kcal</span>}</div>
        <div className="week-chart" role="img" aria-label={`Daily eaten calories. ${days.map((day) => `${day.date}: ${day.totals ? `${Math.round(day.totals.calories)} kcal${day.partial ? ", partial" : ""}` : "no estimate"}`).join(". ")}${calorieTarget ? `. Target ${calorieTarget} kcal.` : ""}`}>
          <div className="week-plot">
            {calorieTarget !== null && calorieTarget !== undefined && <div className="week-target-line" style={{ bottom: `${calorieTarget / maximum * 100}%` }} />}
            <div className="week-bars">{days.map((day) => <div className="week-bar-column" key={day.date}>{day.totals ? <div className={`week-bar${day.partial ? " is-partial" : ""}`} style={{ height: `${day.totals.calories / maximum * 100}%` }} /> : <span className="week-missing-bar" />}</div>)}</div>
          </div>
          <div className="week-axis">{days.map((day) => <div key={day.date}><span>{displayDate(day.date).toLocaleDateString(undefined, { weekday: "short" })}</span><strong>{day.totals ? Math.round(day.totals.calories).toLocaleString() : "—"}{day.totals && day.partial ? "*" : ""}</strong></div>)}</div>
        </div>
        <p className="section-hint week-note">Missing days are excluded from averages.{counted.some((day) => day.partial) ? " *Partial estimates include counted foods only." : ""}</p>
      </>}
    </section>
  </div>;
}
