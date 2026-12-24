import { relevantMemories, searchTerms, type MemoryVersion } from "./memory";
import { combineDiary, diaryWorkflowVersion, isNutritionEstimate, type CalculationMemoryDependency, type DatedEstimateRecord, type FoodEstimate, type NutritionEstimate, type NutritionInput, type SavedEstimate } from "./nutrition";
import { normalizeSearchCharacters, romanizeDevanagari } from "./script-search";

type PreviousEstimate = { estimate_id: string; payload: SavedEstimate; entry_date?: string };
type Candidate = { index: number; item: FoodEstimate; canReuse: boolean };
type HistoricalCandidate = Candidate & { entryDate: string; estimateId: string; itemIndex: number };
type ReuseDecision = FoodEstimate & { reuseIndex?: number | null; basisIndex?: number | null; memoryIds?: string[] };

export const historicalRecordLimit = 180;
const historyStopWords = new Set(["ate", "eaten", "planned", "planning", "later", "today", "tomorrow", "yesterday", "breakfast", "lunch", "dinner", "snack", "update", "actually", "cooked", "khaya", "khaye", "kha", "phir", "bana", "hua"]);

function foodTerms(text: string, script: "romanized" | "original" = "romanized") {
  return new Set([...searchTerms(text, false, script)].filter((word) => !historyStopWords.has(word)));
}

function calculationNames(item: FoodEstimate) {
  const details = item.calculationDetails;
  return details ? [item.name, details.name, ...details.aliases] : [item.name];
}

// Dictation can split a single food name, e.g. हांड वो. Keep a joined search
// spelling alongside the original so the short second word isn't discarded.
function joinedSpellings(text: string) {
  return [...normalizeSearchCharacters(text).matchAll(/(\p{Script=Devanagari}{3,})[ \t]+(\p{Script=Devanagari}{1,2})(?!\p{Script=Devanagari})/gu)]
    .map((match) => match[1] + match[2]);
}

export function withRomanizedCalculationAliases(item: FoodEstimate): FoodEstimate {
  const details = item.calculationDetails;
  if (!details || (item.calculationMethod !== "fresh" && item.calculationMethod !== "scaled")) return item;
  const aliases = new Set(details.aliases);
  for (const name of calculationNames(item)) {
    for (const joined of joinedSpellings(name)) if (joined.length <= 200) aliases.add(joined);
    const latin = romanizeDevanagari(name).trim().toLowerCase();
    if (latin && latin.length <= 200 && latin !== normalizeSearchCharacters(name).trim().toLowerCase()) aliases.add(latin);
  }
  return { ...item, calculationDetails: { ...details, aliases: [...aliases].slice(0, 20) } };
}

function memoryDependencies(item: FoodEstimate, references: MemoryVersion[]) {
  const identity = calculationNames(item).join(" ");
  function matches(memory: MemoryVersion, text: string) {
    const terms = foodTerms(text);
    const subject = memory.name || memory.content.split(/\b(?:holds?|contains?|has|is|per|with)\b|[:;\n]/i)[0];
    return [subject, ...memory.aliases].some((name) => {
      const words = [...foodTerms(name)];
      return words.length > 0 && words.every((word) => terms.has(word));
    });
  }
  const meals = references.filter((memory) => memory.kind === "meal" && matches(memory, identity));
  const ingredients = `${identity} ${item.calculationDetails?.composition?.ingredients.join(" ") ?? ""} ${meals.map((memory) => memory.content).join(" ")}`;
  return references.filter((memory) => memory.kind === "meal" ? meals.includes(memory) : memory.kind === "label" ? matches(memory, ingredients) : matches(memory, `${identity} ${item.portion} ${item.assumption}`));
}

function canReuseItem(item: FoodEstimate, oldReferences: MemoryVersion[], references: MemoryVersion[]) {
  if (item.status === "unclear" || item.nutrients === null || item.cacheEligible === false) return false;
  if (item.memoryDependencies !== undefined) {
    return item.memoryDependencies.every((dependency) => references.some((memory) => memory.memory_id === dependency.memoryId && memory.version === dependency.version));
  }
  const before = memoryDependencies(item, oldReferences);
  const after = memoryDependencies(item, references);
  return before.length === after.length && before.every((memory) => after.some((current) => current.memory_id === memory.memory_id && current.version === memory.version && current.content === memory.content));
}

export function calculationQueryTerms(note: string, references: MemoryVersion[]) {
  const meals = relevantMemories(note, references).filter((memory) => memory.kind === "meal");
  const expanded = [note, ...joinedSpellings(note), ...meals.map((memory) => `${memory.name} ${memory.aliases.join(" ")} ${memory.content}`)].join("\n");
  return [...new Set([...foodTerms(expanded), ...foodTerms(expanded, "original")])];
}

export function catalogEstimateContext(rows: unknown[], references: MemoryVersion[], sameDay: ReturnType<typeof previousEstimateContext> = null): HistoricalCandidate[] {
  const result: HistoricalCandidate[] = [];
  const seen = new Set(sameDay?.items.filter((candidate) => candidate.canReuse).map((candidate) => candidate.item.calculationId).filter(Boolean));
  let length = 0;
  for (const value of rows) {
    if (!value || typeof value !== "object") continue;
    const row = value as { calculation_id: string; estimate_id: string; entry_date: string; item_index: number; item: FoodEstimate };
    if (typeof row.calculation_id !== "string" || typeof row.estimate_id !== "string" || typeof row.entry_date !== "string" || !Number.isSafeInteger(row.item_index) || row.item_index < 0 || !isNutritionEstimate({ items: [row.item], notes: [] })) continue;
    if (seen.has(row.calculation_id) || !canReuseItem(row.item, [], references)) continue;
    const candidate = { index: (sameDay?.items.length ?? 0) + result.length, item: { ...row.item, calculationId: row.calculation_id }, canReuse: true, entryDate: row.entry_date, estimateId: row.estimate_id, itemIndex: row.item_index };
    const size = JSON.stringify(candidate).length;
    if (result.length >= 16 || length + size > 20_000) continue;
    result.push(candidate); seen.add(row.calculation_id); length += size;
  }
  return result;
}

export function previousEstimateContext(previous: PreviousEstimate | null, references: MemoryVersion[]) {
  if (!previous || previous.payload.estimate.workflowVersion !== diaryWorkflowVersion) return null;
  const oldReferences = previous.payload.estimate.references ?? previous.payload.input.references ?? [];
  const candidates: Candidate[] = previous.payload.estimate.items.map((item, index) => ({ index, item, canReuse: canReuseItem(item, oldReferences, references) }));
  const context = { note: combineDiary(previous.payload.input.note, previous.payload.input.planned), items: candidates };
  // Avoid sending an unbounded accumulated snapshot. A large diary can still be estimated normally.
  return JSON.stringify(context).length <= 48_000 ? context : null;
}

// Only the latest calculation for each earlier day participates. Never send another day's diary.
export function historicalEstimateContext(note: string, references: MemoryVersion[], records: DatedEstimateRecord[], date: string, sameDay: ReturnType<typeof previousEstimateContext> = null) {
  const terms = new Set(calculationQueryTerms(note, references));
  const seenDates = new Set<string>();
  const ranked: { score: number; candidate: Omit<HistoricalCandidate, "index"> }[] = [];
  const ordered = [...records].filter((record) => record.entry_date < date).sort((a, b) => b.entry_date.localeCompare(a.entry_date) || b.created_at.localeCompare(a.created_at) || b.estimate_id.localeCompare(a.estimate_id));
  for (const record of ordered.slice(0, historicalRecordLimit)) {
    if (seenDates.has(record.entry_date)) continue;
    seenDates.add(record.entry_date);
    const estimate = record.payload.estimate;
    if (estimate.workflowVersion !== diaryWorkflowVersion) continue;
    const oldReferences = estimate.references ?? record.payload.input.references ?? [];
    for (const [itemIndex, item] of estimate.items.entries()) {
      const score = Math.max(...calculationNames(item).map((name) => {
        const words = [...foodTerms(name)];
        const overlap = words.filter((word) => terms.has(word)).length;
        return overlap ? overlap * 2 + (overlap === words.length ? 3 : 0) : 0;
      }));
      if (!score || !canReuseItem(item, oldReferences, references)) continue;
      ranked.push({ score, candidate: { item, canReuse: true, entryDate: record.entry_date, estimateId: record.estimate_id, itemIndex } });
    }
  }
  ranked.sort((a, b) => b.score - a.score);
  const result: HistoricalCandidate[] = [];
  const calculationKey = (item: FoodEstimate) => JSON.stringify([[...foodTerms(item.name)].sort(), item.portion.toLowerCase(), item.assumption, item.nutrients, memoryDependencies(item, references).map((memory) => [memory.memory_id, memory.version]).sort()]);
  const seenCalculations = new Set((sameDay?.items ?? []).filter((candidate) => candidate.canReuse).map((candidate) => calculationKey(candidate.item)));
  let length = 0;
  for (const { candidate } of ranked) {
    const key = calculationKey(candidate.item);
    if (seenCalculations.has(key)) continue;
    const next = { ...candidate, index: (sameDay?.items.length ?? 0) + result.length };
    const size = JSON.stringify(next).length;
    if (result.length >= 16 || length + size > 20_000) continue;
    result.push(next);
    seenCalculations.add(key);
    length += size;
  }
  return result;
}

export type EstimationInput = NutritionInput & {
  previousEstimate?: { note: string; items: (Omit<Candidate, "index"> & { index: number | null })[] } | null;
  historicalItems?: HistoricalCandidate[];
};

export class EstimateValidationError extends Error {
  constructor(readonly code: string, message: string, readonly itemIndex?: number, readonly candidateIndex?: number) {
    super(message);
  }
}

export function expandReuseDecisions(value: unknown): unknown {
  if (!value || typeof value !== "object" || !("items" in value) || !Array.isArray(value.items)) return value;
  return { ...value, items: value.items.map((item: unknown) => {
    if (!item || typeof item !== "object" || !("name" in item) || !("status" in item) || !("memoryIds" in item) || Object.keys(item).length !== 4) return item;
    // Expand compact selections and questions before validating the stored format.
    const defaults = { portion: "", nutrients: null, assumption: "", source: "estimate", sourceUrls: [], basisIndex: null, calculationDetails: null };
    if ("reuseIndex" in item && item.reuseIndex != null) return { ...defaults, ...item, clarification: null };
    if ("clarification" in item && typeof item.clarification === "string") return { ...defaults, ...item, reuseIndex: null };
    return item;
  }) };
}

function checkDependencies(candidate: FoodEstimate, current: CalculationMemoryDependency[], itemIndex: number, candidateIndex: number) {
  const stored = candidate.memoryDependencies ?? [];
  if (stored.length !== current.length || !stored.every((old) => current.some((ref) => ref.memoryId === old.memoryId && ref.version === old.version))) {
    throw new EstimateValidationError("reuse_memory_mismatch", "The saved items used for this food differ from the candidate. Use the applicable saved recipe, label or measurement and calculate afresh.", itemIndex, candidateIndex);
  }
}

function scaleNutrients(candidate: FoodEstimate, item: FoodEstimate, itemIndex: number, candidateIndex: number) {
  const old = candidate.calculationDetails;
  const next = item.calculationDetails;
  const unit = old?.unit?.trim().toLowerCase();
  if (!candidate.nutrients || !old?.quantity || !next?.quantity || !unit || unit !== next.unit?.trim().toLowerCase()) {
    throw new EstimateValidationError("basis_quantity_mismatch", "Scaling requires two known positive quantities in the same unit. Calculate afresh if either quantity is unknown or the units differ.", itemIndex, candidateIndex);
  }
  const ratio = next.quantity / old.quantity;
  const scale = (value: number) => Math.round(value * ratio * 100) / 100;
  const { calories, protein, carbs, fat } = candidate.nutrients;
  const nutrients = { calories: scale(calories), protein: scale(protein), carbs: scale(carbs), fat: scale(fat) };
  if (!Object.values(nutrients).every(Number.isFinite)) throw new EstimateValidationError("basis_quantity_invalid", "The scaled quantities are invalid. Calculate afresh.", itemIndex, candidateIndex);
  return nutrients;
}

export function applyEstimateReuse(estimate: NutritionEstimate, previous: PreviousEstimate | null, context: ReturnType<typeof previousEstimateContext>, consultedUrls: Set<string>, historicalItems: HistoricalCandidate[] = [], references: MemoryVersion[] = []) {
  const used = new Set<number>();
  const candidates = new Map<number, { item: FoodEstimate; canReuse: boolean; estimateId: string; itemIndex: number; entryDate?: string }>();
  if (previous) for (const candidate of context?.items ?? []) candidates.set(candidate.index, { ...candidate, estimateId: previous.estimate_id, itemIndex: candidate.index, entryDate: previous.entry_date });
  for (const candidate of historicalItems) candidates.set(candidate.index, candidate);
  return estimate.items.map((decisionValue, itemIndex) => {
    const decision = decisionValue as ReuseDecision;
    const { reuseIndex, basisIndex, memoryIds, ...item } = decision;
    if (!Array.isArray(memoryIds)) throw new EstimateValidationError("memory_ids_invalid", "Return memoryIds for every food, using an empty array when no saved item applies.", itemIndex);
    const dependencies: CalculationMemoryDependency[] = [];
    for (const id of new Set(memoryIds)) {
      const memory = references.find((ref) => ref.memory_id === id);
      if (!memory) throw new EstimateValidationError("memory_id_unknown", "Use only exact memory_id values from references.", itemIndex);
      dependencies.push({ memoryId: id, version: memory.version });
    }
    dependencies.sort((a, b) => a.memoryId.localeCompare(b.memoryId));
    if (reuseIndex != null) {
      const candidate = candidates.get(reuseIndex);
      if (!Number.isSafeInteger(reuseIndex)) throw new EstimateValidationError("reuse_index_invalid", "reuseIndex must be an integer from a supplied eligible candidate.", itemIndex);
      if (!candidate) throw new EstimateValidationError("reuse_index_unknown", "reuseIndex does not identify a supplied candidate.", itemIndex, reuseIndex);
      if (!candidate.canReuse) throw new EstimateValidationError("reuse_candidate_ineligible", "The selected candidate is ineligible; recalculate the food.", itemIndex, reuseIndex);
      if (used.has(reuseIndex)) throw new EstimateValidationError("reuse_index_duplicate", "The same reuseIndex has already been used; reconcile duplicate entries or calculate a genuinely separate serving.", itemIndex, reuseIndex);
      if (item.status === "unclear") throw new EstimateValidationError("reuse_status_unclear", "Unclear entries cannot reuse a counted calculation.", itemIndex, reuseIndex);
      if (basisIndex != null) throw new EstimateValidationError("reuse_and_basis_conflict", "Use reuseIndex for exact reuse or basisIndex for scaling; never both.", itemIndex, reuseIndex);
      const portion = item.portion.trim().replace(/\s+/g, " ");
      if (portion && portion !== candidate.item.portion.trim().replace(/\s+/g, " ")) throw new EstimateValidationError("reuse_portion_mismatch", "The returned portion differs from the stored portion; return only name, status, memoryIds and reuseIndex for exact reuse, or recalculate if the amount changed.", itemIndex, reuseIndex);
      checkDependencies(candidate.item, dependencies, itemIndex, reuseIndex);
      used.add(reuseIndex);
      // The model reconciles identity and status. The stored calculation is copied verbatim.
      const reused: FoodEstimate = { ...candidate.item, name: item.name, status: item.status, calculationMethod: "reused", reusedFrom: { estimateId: candidate.estimateId, itemIndex: candidate.itemIndex, ...(candidate.entryDate ? { entryDate: candidate.entryDate } : {}) } };
      delete reused.scaledFrom;
      return reused;
    }
    if (item.status === "unclear") item.nutrients = null;
    if (item.nutrients && !item.portion.trim()) throw new EstimateValidationError("calculated_portion_missing", "A newly calculated food needs its current portion; the empty portion placeholder is only for exact reuse.", itemIndex);
    if (!item.nutrients && !item.clarification?.trim()) throw new EstimateValidationError("missing_nutrients_or_clarification", "A clearly described food must be calculated or explicitly reused by index. Exclude it only if a specific unresolved question prevents estimation.", itemIndex);
    const basis = basisIndex == null ? undefined : candidates.get(basisIndex);
    if (basisIndex != null) {
      if (!Number.isSafeInteger(basisIndex)) throw new EstimateValidationError("basis_index_invalid", "basisIndex must be an integer from a supplied eligible candidate.", itemIndex);
      if (!basis) throw new EstimateValidationError("basis_index_unknown", "basisIndex does not identify a supplied candidate.", itemIndex, basisIndex);
      if (!basis.canReuse || !basis.item.nutrients) throw new EstimateValidationError("basis_candidate_ineligible", "The selected calculation cannot be used as a proportional basis; recalculate the food.", itemIndex, basisIndex);
      checkDependencies(basis.item, dependencies, itemIndex, basisIndex);
      if (item.nutrients) item.nutrients = scaleNutrients(basis.item, item, itemIndex, basisIndex);
    }
    const allowedUrls = new Set([...consultedUrls, ...(basis?.item.sourceUrls ?? [])]);
    item.sourceUrls = item.sourceUrls.filter((url) => allowedUrls.has(url));
    if (item.source === "web label" && !item.sourceUrls.length) {
      item.source = "estimate";
      item.assumption += " The claimed online label could not be linked to a retrieved source.";
    }
    delete item.calculationId;
    delete item.reusedFrom;
    delete item.scaledFrom;
    delete item.cacheEligible;
    item.calculationMethod = !item.nutrients ? "excluded" : basis ? "scaled" : "fresh";
    if (basis && item.nutrients) item.scaledFrom = { estimateId: basis.estimateId, itemIndex: basis.itemIndex, ...(basis.entryDate ? { entryDate: basis.entryDate } : {}) };
    item.memoryDependencies = dependencies;
    item.dependencyMode = basis?.item.dependencyMode === "inferred" ? "inferred" : "explicit";
    return item;
  });
}
