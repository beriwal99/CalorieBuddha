"use client";

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { readSavedEstimate, sumNutrition, type Nutrients, type SavedEstimate } from "@/lib/nutrition";
import { targetFields, type DailyTargets } from "@/lib/nutrition-targets";
import { useAccount } from "./account";
import { browserEstimateHistory } from "./use-estimates";

type TrendDay = { date: string; totals: Nutrients | null; partial: boolean; hasPlans: boolean };

function eatenDay(date: string, saved: SavedEstimate | null): TrendDay {
  const eaten = saved?.estimate.items.filter((item) => item.status === "eaten" || item.status === "unclear") ?? [];
  const { totals, missing, count } = sumNutrition(eaten);
  return { date, totals: count > missing ? totals : null, partial: missing > 0, hasPlans: saved?.estimate.items.some(item => item.status === "planned") ?? false };
}

const labels = { calories: "Calories", protein: "Protein", carbs: "Carbs", fat: "Fat" };
const displayDate = (date: string) => new Date(`${date}T12:00:00`);

function monthStart(month: string, offset: number) {
  const date = displayDate(month + "-01");
  date.setMonth(date.getMonth() + offset);
  return date.toLocaleDateString("sv-SE").slice(0, 7);
}

function rangeDates(today: string, month: string | null, includeToday: boolean) {
  const end = displayDate(today);
  if (month && month !== today.slice(0, 7)) {
    const first = displayDate(month + "-01");
    end.setFullYear(first.getFullYear(), first.getMonth() + 1, 0);
  }
  if (!includeToday && (!month || month === today.slice(0, 7))) end.setDate(end.getDate() - 1);
  if (month && month !== end.toLocaleDateString("sv-SE").slice(0, 7)) return [];
  const count = month ? end.getDate() : 7;
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(end);
    date.setDate(end.getDate() + index - count + 1);
    return date.toLocaleDateString("sv-SE");
  });
}

async function loadTrends(client: NonNullable<ReturnType<typeof useAccount>>["client"], dates: string[]) {
  const { data, error } = await client.rpc("daily_trends_with_plans", { p_start: dates[0], p_end: dates[dates.length - 1] });
  const rows = new Map<string, TrendDay>();
  if (!error) {
    for (const row of data) {
      const { entry_date, partial, calories, protein, carbs, fat } = row;
      rows.set(entry_date, { date: entry_date, partial, hasPlans: row.has_plans, totals: calories === null ? null : { calories, protein, carbs, fat } });
    }
  } else {
    // Support projects that still have only the weekly RPC.
    if (!["PGRST202", "42883"].includes(error.code)) throw error;
    for (let index = dates.length - 1; index >= 0; index -= 7) {
      const week = await client.rpc("latest_week_estimates", { p_end_date: dates[index] });
      if (week.error) throw week.error;
      for (const row of week.data) rows.set(row.entry_date, eatenDay(row.entry_date, readSavedEstimate(JSON.stringify(row.payload))));
    }
  }
  return dates.map(date => rows.get(date) ?? eatenDay(date, null));
}

export default function TrendsPanel({ today, targets, onSelect }: { today: string; targets?: DailyTargets; onSelect: (date: string) => void }) {
  const [month, setMonth] = useState<string | null>(null);
  const [includeToday, setIncludeToday] = useState(true);
  const currentRange = !month || month === today.slice(0, 7);
  const dates = useMemo(() => rangeDates(today, month, includeToday), [today, month, includeToday]);
  const [selected, setSelected] = useState<string | null>(null);
  const account = useAccount();
  const client = account?.client;
  const userId = account?.session.user.id;
  const [days, setDays] = useState<TrendDay[] | null>(null);
  const [error, setError] = useState("");

  function resetResults() {
    setDays(null);
    setError("");
    setSelected(null);
  }

  function changeRange(next: string | null) {
    if (month === next) return;
    setMonth(next);
    resetResults();
  }

  useEffect(() => {
    let cancelled = false;
    let sequence = 0;
    async function load() {
      const version = ++sequence;
      try {
        let result: TrendDay[];
        if (client && userId && dates.length) {
          result = await loadTrends(client, dates);
        } else {
          result = dates.map((date) => eatenDay(date, browserEstimateHistory(date)[0]?.payload ?? null));
        }
        if (!cancelled && version === sequence) { setDays(result); setError(""); }
      } catch {
        if (!cancelled && version === sequence) setError("Could not load trends. Refresh and try again.");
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

  const openPlan = (day: TrendDay) => day.date < today && day.hasPlans;
  const active = days?.find(day => day.date === selected);
  return <div className="trend-screen">
    <section className="reference-card trend-card" aria-labelledby="trend-title">
      <div className="trend-switch">
        <button aria-pressed={!month} onClick={() => changeRange(null)}>Last 7 days</button>
        <button aria-pressed={!!month} onClick={() => changeRange(today.slice(0, 7))}>Calendar month</button>
      </div>
      {month ? <div className="trend-month">
        <button className="nav-button" aria-label="Previous month" onClick={() => changeRange(monthStart(month, -1))}>‹</button>
        <h2 id="trend-title">{displayDate(month + "-01").toLocaleDateString(undefined, { month: "long", year: "numeric" })}</h2>
        <button className="nav-button" aria-label="Next month" disabled={month >= today.slice(0, 7)} onClick={() => changeRange(monthStart(month, 1))}>›</button>
      </div> : <h2 id="trend-title" className="trend-date-range">{dateRange}</h2>}
      {currentRange && <label className="trend-today">
        <input type="checkbox" checked={includeToday} onChange={event => {
          setIncludeToday(event.target.checked);
          resetResults();
        }} />
        Include today
      </label>}
      {error && <p className="save-error" role="alert">{error}</p>}
      {!days && !error && <p className="section-hint">Loading trends…</p>}
      {days && !dates.length && <p className="section-hint">No earlier days this month.</p>}
      {days && dates.length > 0 && <>
        <p className="section-hint">Daily eaten averages · {counted.length} of {dates.length} days counted</p>
        <div className="trend-averages">{targetFields.map((field) => <div key={field}><span>{labels[field]}</span><strong>{average(field)} <small>{field === "calories" ? "kcal" : "g"}</small></strong></div>)}</div>
        <div className="trend-chart-heading"><h3>Daily calories eaten</h3>{calorieTarget !== null && calorieTarget !== undefined && <span className="trend-target-label">Target {calorieTarget.toLocaleString()} kcal</span>}</div>
        <div className={month ? "trend-chart monthly" : "trend-chart"} style={{ "--days": dates.length } as CSSProperties}>
          <div className="trend-plot">
            {calorieTarget !== null && calorieTarget !== undefined && <div className="trend-target-line" style={{ bottom: `${calorieTarget / maximum * 100}%` }} />}
            <div className="trend-bars">{days.map(day => (
              <button className="trend-bar-column" key={day.date} aria-pressed={day.date === selected}
                aria-label={day.date + (day.totals ? ", " + Math.round(day.totals.calories) + " kcal" : ", no eaten estimate") + (openPlan(day) ? ", plan still open" : "")}
                onClick={() => setSelected(day.date)}>
                {openPlan(day) && <span className="plan-dot" aria-hidden="true" />}
                {day.totals
                  ? <div className={day.partial ? "trend-bar is-partial" : "trend-bar"} style={{ height: day.totals.calories / maximum * 100 + "%" }} />
                  : <span className="trend-missing-bar" />}
              </button>
            ))}</div>
          </div>
          <div className="trend-axis">{days.map((day, index) => <div key={day.date}>
            {month ? (index % 5 === 0 && <span>{index + 1}</span>) : <>
              <span>{displayDate(day.date).toLocaleDateString(undefined, { weekday: "short" })}</span>
              <strong>{day.totals ? Math.round(day.totals.calories).toLocaleString() : "—"}{day.totals && day.partial ? "*" : ""}</strong>
            </>}
          </div>)}</div>
        </div>
        {days.some(openPlan) && <p className="plan-legend"><span className="plan-dot" /> Plan still open</p>}
        {active && <div className="trend-selection" aria-live="polite">
          <strong>{displayDate(active.date).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</strong>
          <span>{active.totals ? [Math.round(active.totals.calories) + " kcal", ...targetFields.slice(1).map(field => labels[field] + " " + Math.round(active.totals![field]) + " g")].join(" · ") : "No eaten estimate"}{active.partial && " · Partial"}</span>
          {openPlan(active) && <span>Plan still open</span>}
          <button className="secondary-button" onClick={() => onSelect(active.date)}>Open diary</button>
        </div>}
        <p className="section-hint trend-note">Missing days are excluded from averages.{counted.some((day) => day.partial) ? " Partial estimates include counted foods only." : ""}</p>
      </>}
    </section>
  </div>;
}
