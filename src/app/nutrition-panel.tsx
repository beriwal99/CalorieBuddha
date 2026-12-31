"use client";

import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { claudeNutritionModel, diaryWorkflowVersion, isNutritionEstimate, nutritionModel, previousAssumptionContext, sameInput, sumNutrition, type EstimateRecord, type FoodEstimate, type NutritionEstimate, type NutritionInput, type Nutrients } from "@/lib/nutrition";
import { browserHistoricalEstimates, useEstimates } from "./use-estimates";
import { useAccount } from "./account";
import { memoryName, type MemoryVersion } from "@/lib/memory";
import type { useMemories } from "./use-memories";
import { targetFields, type DailyTargets } from "@/lib/nutrition-targets";
import MemorySuggestionCard from "./memory-suggestion";

const macroLabels = { protein: "Protein", carbs: "Carbs", fat: "Fat" };
const macroFields = ["protein", "carbs", "fat"] as const;

function TargetRemaining({ totals, targets, partial }: { totals: Nutrients; targets: DailyTargets; partial: boolean }) {
  return <div className="target-remaining">
    <strong>{partial ? "Daily targets · counted foods only" : "Daily targets"}</strong>
    {targetFields.map((field) => {
      const target = targets[field];
      if (target === null) return null;
      const difference = Math.round((target - totals[field]) * 10) / 10;
      const over = difference < 0;
      const value = Math.abs(difference).toLocaleString(undefined, { maximumFractionDigits: 1 });
      const unit = field === "calories" ? "kcal" : "g";
      return <div key={field}>
        <span>{field === "calories" ? "Calories" : macroLabels[field]} · {target.toLocaleString()} {unit}</span>
        <span className={over ? "target-over" : undefined}>{value} {unit} {over ? "over" : "left"}</span>
      </div>;
    })}
  </div>;
}

function Total({ label, summary, targets, expanded, onToggle }: { expanded?: boolean; onToggle?: () => void; label: string; summary: ReturnType<typeof sumNutrition>; targets?: DailyTargets }) {
  const { totals, missing, count } = summary;
  const hasValues = count === 0 || missing < count;
  const amount = (field: keyof Nutrients) => hasValues ? Math.round(totals[field]).toLocaleString() : "—";
  const content = (
    <>
      <span className="total-label">{label}</span>
      <strong className="calories">{amount("calories")}<small> kcal</small>
        {hasValues && targets?.calories && <small className="calorie-target"> of {targets.calories.toLocaleString()}</small>}
      </strong>
      <span className="macro-line">
        {macroFields.map((field) => (
          <span key={field}>
            {macroLabels[field]} <b>{amount(field)}{hasValues && " g"}</b>
          </span>
        ))}
      </span>
      {missing > 0 && <span className="partial-label">{missing} item{missing === 1 ? "" : "s"} excluded</span>}
    </>
  );
  if (!targets || !hasValues) return <div className="nutrition-total">{content}</div>;
  return (
    <details className="nutrition-total" open={expanded}>
      <summary onClick={event => {
        event.preventDefault();
        onToggle?.();
      }}>{content}</summary>
      <TargetRemaining totals={totals} targets={targets} partial={missing > 0} />
    </details>
  );
}

function historicalCalories({ totals, missing, count }: ReturnType<typeof sumNutrition>) {
  return missing > 0 && missing === count ? "—" : Math.round(totals.calories).toLocaleString();
}

function dailyTotals(items: FoodEstimate[]) {
  const eaten = sumNutrition(items.filter((item) => item.status !== "planned"));
  const projected = sumNutrition(items);
  const differs = eaten.missing !== projected.missing ||
    targetFields.some((field) => eaten.totals[field] !== projected.totals[field]);
  return { eaten, projected: differs ? projected : null };
}

function MemoryReference({ reference }: { reference: MemoryVersion }) {
  return <article className="memory-reference">
    <div className="memory-reference-heading"><strong>{memoryName(reference)}</strong><span>v{reference.version}</span></div>
    <p className="memory-content">{reference.content}</p>
  </article>;
}

function calculationMethod(item: FoodEstimate) {
  return item.calculationMethod ?? (item.reusedFrom ? "reused" : item.nutrients ? "unknown" : "excluded");
}

const methodLabels = { reused: "Exact reuse", scaled: "Scaled from earlier calculation", fresh: "Calculated afresh", excluded: "Excluded", unknown: "Method unrecorded" };

function EstimateUsageDetails({ estimate }: { estimate: NutritionEstimate }) {
  const usage = estimate.claudeUsage;
  const counts = { reused: 0, scaled: 0, fresh: 0, excluded: 0, unknown: 0 };
  for (const item of estimate.items) counts[calculationMethod(item)]++;
  return (
    <details className="reference-details">
      <summary>Calculation reuse &amp; API usage</summary>
      <p className="section-hint">{counts.reused} reused · {counts.scaled} scaled · {counts.fresh} fresh{counts.excluded ? ` · ${counts.excluded} excluded` : ""}{counts.unknown ? ` · ${counts.unknown} unrecorded` : ""}</p>
      {usage ? <>
        <p className="section-hint"><strong>{usage.apiCalls} API {usage.apiCalls === 1 ? "call" : "calls"}</strong> · {usage.validationRetries} validation {usage.validationRetries === 1 ? "retry" : "retries"}{usage.measuredCalls > 0 && ` · ${usage.webSearches} web ${usage.webSearches === 1 ? "search" : "searches"}`}</p>
        {usage.measuredCalls > 0 && <p className="section-hint">Input tokens {(usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens).toLocaleString()} · Output tokens {usage.outputTokens.toLocaleString()}<br />Cache read {usage.cacheReadTokens.toLocaleString()} · Cache write {usage.cacheWriteTokens.toLocaleString()}</p>}
        {usage.measuredCalls < usage.apiCalls && <p className="section-hint">Usage reported for {usage.measuredCalls} of {usage.apiCalls} calls.</p>}
      </> : <p className="section-hint">Claude token usage was unrecorded for this estimate.</p>}
      <ul className="estimate-usage-items">{estimate.items.map((item, index) => <li key={index}><span>{item.name}</span><span>{methodLabels[calculationMethod(item)]}</span></li>)}</ul>
    </details>
  );
}

function PreviousEstimate({ record }: { record: EstimateRecord }) {
  const { estimate, input } = record.payload;
  const { eaten, projected } = dailyTotals(estimate.items);
  return (
    <details className="history-entry">
      <summary>
        <span className="history-date">{new Date(record.created_at).toLocaleString()}</span>
        <span className="history-calories"><span>{historicalCalories(eaten)} kcal eaten</span>{projected && <span>{historicalCalories(projected)} kcal projected</span>}</span>
      </summary>
      <div className="history-body">
        <div className="nutrition-grid history-totals">
          <Total label="Eaten" summary={eaten} />
          {projected && <Total label="Projected" summary={projected} />}
        </div>
        <h4>Diary at the time</h4>
        <p className="memory-content">{input.note}</p>
        {estimate.items.length > 0 && <h4>Food breakdown &amp; assumptions</h4>}
        {estimate.items.map((item, index) => <p className="section-hint" key={index}><strong>{item.name}</strong> · {item.status} · {item.nutrients && item.status !== "unclear" ? `${Math.round(item.nutrients.calories)} kcal` : "Excluded"}<br />{item.assumption}</p>)}
        {!!estimate.references?.length && <h4>Saved items referenced</h4>}
        {estimate.references?.map((reference) => <MemoryReference key={reference.memory_id} reference={reference} />)}
        <EstimateUsageDetails estimate={estimate} />
      </div>
    </details>
  );
}

function DiaryCorrection({ item, question, occurrence, onAdd, disabled }: { item: FoodEstimate; question?: string; occurrence?: number; onAdd: (text: string) => boolean; disabled: boolean }) {
  const fieldId = useId();
  const [open, setOpen] = useState(Boolean(question));
  const [text, setText] = useState("");
  const [added, setAdded] = useState(false);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!text.trim() || disabled) return;
    const target = `${item.name}${occurrence !== undefined ? ` (${item.status}, earlier estimate item ${occurrence})` : item.status === "planned" ? " (planned)" : ""}`;
    const entry = `${question ? "Clarification" : "Correction"} for ${target}: ${text.trim()}`;
    if (onAdd(entry)) {
      setText("");
      setOpen(false);
      setAdded(true);
    }
  }

  return <div className={`diary-correction${open ? " is-open" : ""}`}>
    {open ? <form className="correction-form" onSubmit={submit}>
      <label htmlFor={fieldId}>{question ? "Your answer" : "What should be corrected?"}</label>
      <textarea id={fieldId} rows={2} value={text} onChange={(event) => setText(event.target.value)} placeholder={question ? "Include the relevant food, amount or detail…" : "Add the correct amount, ingredients or details…"} disabled={disabled} />
      <div className="correction-actions"><button className="estimate-button" type="submit" disabled={disabled || !text.trim()}>Add to diary</button><button className="quiet-button" type="button" onClick={() => { setOpen(false); setText(""); }}>Cancel</button></div>
    </form> : <div className="correction-action-row">
      <button type="button" className="secondary-button correction-toggle" aria-label={question ? `Answer clarification for ${item.name}` : `Any correction for ${item.name}?`} disabled={disabled} onClick={() => setOpen(true)}>{question ? added ? "Add another answer" : "Answer question" : "Any correction?"}</button>
      {added && <span className="correction-added" role="status"><span aria-hidden="true">✓</span> Added to diary</span>}
    </div>}
  </div>;
}

export default function NutritionPanel({ refresh, date, input, onClarify, onAddCorrection, memories, ready, children, voice, targets }: { refresh: number; date: string; input: NutritionInput; onClarify: () => void; onAddCorrection: (text: string) => boolean; memories: ReturnType<typeof useMemories>; ready: boolean; children: ReactNode; voice: ReactNode; targets?: DailyTargets }) {
  const account = useAccount();
  const history = useEstimates(date, refresh);
  const saved = history.records[0]?.payload;
  const cleared = saved?.cleared === true;
  const previous = history.records.slice(1).filter(record => !record.payload.cleared);
  const hasFood = Boolean(input.note.trim());
  const canClear = !hasFood && !!saved && !cleared;
  const oldWorkflow = Boolean(saved && saved.estimate.workflowVersion !== diaryWorkflowVersion);
  const current = saved?.estimate ?? null;
  const outdated = Boolean(saved && (oldWorkflow || !sameInput(saved.input, input)));
  const [expanded, setExpanded] = useState(false);
  const toggleTotals = () => setExpanded(open => !open);
  const [pending, setPending] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);

  useEffect(() => () => request.current?.abort(), []);

  async function clearEstimate() {
    if (hasFood || cleared || pending || clearing) return;
    setClearing(true);
    setError("");
    try {
      await history.clear({
        cleared: true,
        input: { note: input.note, shake: "", labels: "" },
        estimate: { items: [], notes: [], workflowVersion: diaryWorkflowVersion },
      });
    } catch {
      setError("Could not clear the estimate. Please try again.");
    } finally {
      setClearing(false);
    }
  }

  async function estimate() {
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError("");
    try {
      const token = account ? (await account.client.auth.getSession()).data.session?.access_token : undefined;
      const response = await fetch("/api/nutrition", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ ...input, references: account ? undefined : input.references, previousAssumptions: account ? undefined : previousAssumptionContext(saved), previousRecord: account ? undefined : history.records[0], historicalRecords: account ? undefined : browserHistoricalEstimates(date), date }),
        signal: controller.signal,
      });
      const data = await response.json();
      if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : "Could not estimate nutrition.");
      if (!isNutritionEstimate(data)) throw new Error("The estimate was incomplete. Please try again.");
      const record = data as typeof data & { recordId?: string; recordTime?: string };
      if (!controller.signal.aborted) history.save({ input: { ...input, references: data.references }, estimate: data }, record.recordId, record.recordTime);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Could not estimate nutrition.");
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  }

  const projected = current?.items ?? [];
  const planned = projected.filter((item) => item.status === "planned");
  const unresolved = projected.filter((item) => item.status === "unclear" || !item.nutrients);
  const estimated = projected.filter((item): item is FoodEstimate & { nutrients: Nutrients } => item.status !== "unclear" && item.nutrients !== null);
  const plannedSummary = sumNutrition(planned);
  const totals = dailyTotals(projected);
  const status = clearing ? "Clearing…" : pending ? "Estimating…" : outdated ? "Outdated" : !history.ready ? "Loading…" : cleared ? "Estimate cleared" : null;
  const estimateId = history.records[0]?.estimate_id;
  const occurrence = (item: FoodEstimate) => projected.filter((other) => other.name.toLowerCase() === item.name.toLowerCase()).length > 1 ? projected.indexOf(item) + 1 : undefined;

  return (
    <div className="diary-content">
      {(projected.length > 0 || status) && <section className="sticky-nutrition" aria-label="Nutrition totals">
        {status && <span className={`summary-status${outdated && !pending ? " is-outdated" : ""}`} role="status">{status}</span>}
        {(projected.length > 0 || cleared) && <div className="compact-totals">
          <Total label="Eaten" summary={totals.eaten} targets={targets} expanded={expanded} onToggle={toggleTotals} />
          {totals.projected && <Total label="Projected" summary={totals.projected} targets={targets} expanded={expanded} onToggle={toggleTotals} />}
        </div>}
      </section>}

      <section className="note-card" aria-labelledby="note-label">
        {children}
        <div className="note-actions">
          {voice}
          <button className="estimate-button" type="button" onClick={canClear ? clearEstimate : estimate} disabled={pending || clearing || !ready || !history.ready || (!hasFood && !canClear)}>
            {clearing ? "Clearing…" : pending ? "Estimating…" : canClear ? "Clear estimate" : current && !cleared ? "Re-estimate" : "Estimate"}
          </button>
        </div>
      </section>
      {error && <p className="save-error" role="alert">{error}</p>}
      {history.error && <p className="save-error" role="alert">{history.error}</p>}
      {current && (
        <section className="nutrition-card" aria-label="Nutrition estimate details">
          {totals.projected && <p className="section-hint totals-hint">Projected = eaten + planned.</p>}
          {planned.length > 0 && <p className="planned-summary">Planned only: {plannedSummary.missing === plannedSummary.count ? "—" : Math.round(plannedSummary.totals.calories).toLocaleString()} kcal estimated{plannedSummary.missing > 0 ? " · incomplete" : ""}</p>}
          {!cleared && current.items.length === 0 && <p className="section-hint">No food entries were identified.</p>}
          {unresolved.length > 0 && (
            <details className="clarification-card clarification-details">
              <summary>{unresolved.length} {unresolved.length === 1 ? "entry needs" : "entries need"} clarification</summary>
              <p>These entries are excluded from the nutrition totals.</p>
              <ul>{unresolved.map((item) => (
                <li key={`${estimateId}:${projected.indexOf(item)}`}>
                  <strong>{item.name}</strong>
                  <p>{item.clarification || item.assumption || "Can you add the food, amount, and whether it was eaten or planned?"}</p>
                  {item.assumption && item.assumption !== item.clarification && <p className="clarification-reason">{item.assumption}</p>}
                  {item.clarification?.trim() && <DiaryCorrection item={item} question={item.clarification} occurrence={occurrence(item)} onAdd={onAddCorrection} disabled={!ready} />}
                </li>
              ))}</ul>
              {unresolved.some((item) => !item.clarification?.trim()) && <button type="button" className="secondary-button" onClick={onClarify}>Add details in diary</button>}
            </details>
          )}
          {!!current.memorySuggestions?.length && <details className="memory-suggestions"><summary>Remember for next time? ({current.memorySuggestions.length})</summary>{current.memorySuggestions.map((suggestion, index) => <MemorySuggestionCard key={`${history.records[0]?.estimate_id}:${index}`} suggestion={suggestion} references={current.references ?? []} store={memories} />)}</details>}
          {(estimated.length > 0 || current.notes.length > 0) && (
            <details className="food-breakdown">
              <summary>Food breakdown &amp; assumptions <span>{estimated.length} items</span></summary>
              {(["eaten", "planned"] as const).map((status) => {
                const items = estimated.filter((item) => item.status === status);
                if (!items.length) return null;
                return (
                  <div className="estimate-group" key={status}>
                    <h3>{status === "eaten" ? "Eaten foods" : "Planned foods"}</h3>
                    {items.map((item) => (
                      <div className="food-item" key={`${estimateId}:${projected.indexOf(item)}`}>
                        <div className="food-heading"><strong>{item.name}</strong><strong>{`${Math.round(item.nutrients.calories)} kcal`}</strong></div>
                        <p>{item.portion} · {macroFields.map((field) => `${macroLabels[field]} ${Math.round(item.nutrients[field])}g`).join(" · ")}</p>
                        {current.references?.filter((ref) => item.memoryDependencies?.some((dep) => dep.memoryId === ref.memory_id && dep.version === ref.version)).map((ref) => (
                          <p key={ref.memory_id} className="section-hint">Saved item · {memoryName(ref)} · v{ref.version}</p>
                        ))}
                        <p className="food-assumption">Assumption: {item.assumption || "No additional assumptions stated."}</p>
                        <div className="food-meta">
                          <p className="food-source"><span className="food-source-label">{item.source === "user label" ? "Your nutrition label" : item.source === "web label" ? "Online nutrition label" : "Approximate estimate"}</span>{item.reusedFrom && <span className="food-source-label">{item.reusedFrom.entryDate && item.reusedFrom.entryDate !== date ? `Reused from ${new Date(`${item.reusedFrom.entryDate}T12:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}` : "Reused estimate"}</span>}{item.sourceUrls.map((url, index) => <span key={url}> · <a href={url} target="_blank" rel="noreferrer">Source {index + 1}</a></span>)}</p>
                          <DiaryCorrection item={item} occurrence={occurrence(item)} onAdd={onAddCorrection} disabled={!ready} />
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })}
              {current.notes.length > 0 && (
                <section className="estimate-notes-section" aria-label="General estimate notes">
                  <h3>General estimate notes</h3>
                  <ul className="estimate-notes">{current.notes.map((note, index) => <li key={index}>{note}</li>)}</ul>
                </section>
              )}
            </details>
          )}
          {!cleared && <>
          <p className="section-hint estimate-attribution">{current.model === claudeNutritionModel ? "Estimated with Claude Haiku 5.5. " : current.model === nutritionModel ? "Estimated with GPT-6.1 Terra. " : ""}Values are approximate.</p>
          <EstimateUsageDetails estimate={current} />
          </>}
          {!!current.references?.length && <details className="reference-details"><summary>Saved items referenced ({current.references.length})</summary>{current.references.map((reference) => <MemoryReference key={reference.memory_id} reference={reference} />)}</details>}
          {previous.length > 0 && <details className="reference-details previous-estimates"><summary>Previous estimates ({previous.length})</summary><div className="history-list">{previous.map((record) => <PreviousEstimate key={record.estimate_id} record={record} />)}</div></details>}
        </section>
      )}
    </div>
  );
}
