import { isMemorySuggestion, isMemoryVersion, type MemorySuggestion, type MemoryVersion } from "./memory";

export type NutritionInput = { note: string; planned?: string; shake: string; labels: string; references?: MemoryVersion[]; previousAssumptions?: string };

export type Nutrients = {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
};

export type CalculationDetails = {
  name: string;
  aliases: string[];
  quantity: number | null;
  unit: string | null;
  composition: { ingredients: string[]; preparation: string | null; brand: string | null } | null;
};

export type CalculationMemoryDependency = { memoryId: string; version: number };
type CalculationOrigin = { estimateId: string; itemIndex: number; entryDate?: string };
export type ClaudeUsage = {
  apiCalls: number;
  measuredCalls: number;
  validationRetries: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  webSearches: number;
};

export type FoodEstimate = {
  name: string;
  portion: string;
  status: "eaten" | "planned" | "unclear";
  nutrients: Nutrients | null;
  assumption: string;
  clarification?: string | null;
  source: "user label" | "web label" | "estimate";
  sourceUrls: string[];
  calculationMethod?: "reused" | "scaled" | "fresh" | "excluded";
  reusedFrom?: CalculationOrigin;
  scaledFrom?: CalculationOrigin;
  calculationId?: string;
  calculationDetails?: CalculationDetails | null;
  memoryDependencies?: CalculationMemoryDependency[];
  dependencyMode?: "explicit" | "inferred";
  cacheEligible?: boolean;
};

export type NutritionEstimate = {
  items: FoodEstimate[];
  notes: string[];
  model?: string;
  workflowVersion?: number;
  references?: MemoryVersion[];
  memorySuggestions?: MemorySuggestion[];
  claudeUsage?: ClaudeUsage;
};

export type SavedEstimate = {
  cleared?: boolean;
  input: NutritionInput;
  estimate: NutritionEstimate;
};

export type EstimateRecord = { estimate_id: string; created_at: string; payload: SavedEstimate };
export type DatedEstimateRecord = EstimateRecord & { entry_date: string };

export const nutritionModel = "gpt-6.1-terra";
export const claudeNutritionModel = "claude-haiku-5-5";
export const diaryWorkflowVersion = 2;
export const maxNoteLength = 25_000;
export const maxShakeLength = 2_000;
export const maxLabelsLength = 6_000;
export const defaultShake = "1 scoop Muscle Nectar creatine; 1 scoop Nutrabay unflavoured pea protein isolate; around 250 ml milk after removing the malai.";

export function isNutritionInput(value: unknown): value is NutritionInput {
  if (!value || typeof value !== "object") return false;
  const input = value as NutritionInput;
  return typeof input.note === "string" &&
    (input.planned === undefined || typeof input.planned === "string") &&
    combineDiary(input.note, input.planned).length <= maxNoteLength &&
    typeof input.shake === "string" && input.shake.length <= maxShakeLength &&
    typeof input.labels === "string" && input.labels.length <= maxLabelsLength &&
    (input.previousAssumptions === undefined || (typeof input.previousAssumptions === "string" && input.previousAssumptions.length <= 6000)) &&
    (input.references === undefined || (Array.isArray(input.references) && input.references.length <= 60 && input.references.every(isMemoryVersion) && JSON.stringify(input.references).length <= 31_000));
}

export function combineDiary(note: string, planned = "") {
  if (!planned.trim()) return note;
  return `${note}${note ? "\n\n" : ""}Previously planned meals:\n${planned}`;
}

export function isNutritionEstimate(value: unknown): value is NutritionEstimate {
  if (!value || typeof value !== "object") return false;
  const estimate = value as NutritionEstimate;
  return (estimate.model === undefined || typeof estimate.model === "string") &&
    (estimate.workflowVersion === undefined || typeof estimate.workflowVersion === "number") &&
    (estimate.references === undefined || (Array.isArray(estimate.references) && estimate.references.every(isMemoryVersion))) &&
    (estimate.memorySuggestions === undefined || (Array.isArray(estimate.memorySuggestions) && estimate.memorySuggestions.length <= 12 && estimate.memorySuggestions.every(isMemorySuggestion))) &&
    (estimate.claudeUsage === undefined || isClaudeUsage(estimate.claudeUsage)) &&
    Array.isArray(estimate.notes) && estimate.notes.every((note) => typeof note === "string") &&
    Array.isArray(estimate.items) && estimate.items.every((item) => {
      if (!item || typeof item !== "object") return false;
      const nutrients = item.nutrients;
      return typeof item.name === "string" && typeof item.portion === "string" &&
        (item.status === "eaten" || item.status === "planned" || item.status === "unclear") && typeof item.assumption === "string" &&
        (item.clarification === undefined || item.clarification === null || typeof item.clarification === "string") &&
        (item.calculationMethod === undefined || ["reused", "scaled", "fresh", "excluded"].includes(item.calculationMethod)) &&
        (item.reusedFrom === undefined || isCalculationOrigin(item.reusedFrom)) &&
        (item.scaledFrom === undefined || isCalculationOrigin(item.scaledFrom)) &&
        (item.calculationId === undefined || typeof item.calculationId === "string") &&
        (item.calculationDetails === undefined || item.calculationDetails === null || isCalculationDetails(item.calculationDetails)) &&
        (item.memoryDependencies === undefined || (Array.isArray(item.memoryDependencies) && item.memoryDependencies.every((dependency) => dependency && typeof dependency.memoryId === "string" && Number.isSafeInteger(dependency.version) && dependency.version > 0))) &&
        (item.dependencyMode === undefined || item.dependencyMode === "explicit" || item.dependencyMode === "inferred") &&
        (item.cacheEligible === undefined || typeof item.cacheEligible === "boolean") &&
        ["user label", "web label", "estimate"].includes(item.source) &&
        Array.isArray(item.sourceUrls) && item.sourceUrls.every((url) => typeof url === "string" && /^https?:\/\//i.test(url)) &&
        (nutrients === null || (typeof nutrients === "object" && nutrients !== null &&
          [nutrients.calories, nutrients.protein, nutrients.carbs, nutrients.fat].every((number) =>
            typeof number === "number" && Number.isFinite(number) && number >= 0,
          )));
    });
}

function isCalculationOrigin(origin: CalculationOrigin) {
  return typeof origin?.estimateId === "string" && Number.isSafeInteger(origin.itemIndex) && origin.itemIndex >= 0 && (origin.entryDate === undefined || typeof origin.entryDate === "string");
}

function isClaudeUsage(usage: ClaudeUsage) {
  return !!usage && [usage.apiCalls, usage.measuredCalls, usage.validationRetries, usage.inputTokens, usage.outputTokens, usage.cacheReadTokens, usage.cacheWriteTokens, usage.webSearches].every((value) => Number.isSafeInteger(value) && value >= 0) && usage.measuredCalls <= usage.apiCalls;
}

function isCalculationDetails(value: unknown): value is CalculationDetails {
  if (!value || typeof value !== "object") return false;
  const details = value as CalculationDetails;
  const composition = details.composition;
  return typeof details.name === "string" && !!details.name.trim() && details.name.length <= 500 &&
    Array.isArray(details.aliases) && details.aliases.length <= 20 && details.aliases.every((alias) => typeof alias === "string" && alias.length <= 200) &&
    (details.quantity === null || (typeof details.quantity === "number" && Number.isFinite(details.quantity) && details.quantity > 0)) &&
    (details.unit === null || typeof details.unit === "string") &&
    (composition === null || (typeof composition === "object" && composition !== null && Array.isArray(composition.ingredients) && composition.ingredients.every((ingredient) => typeof ingredient === "string") && (composition.preparation === null || typeof composition.preparation === "string") && (composition.brand === null || typeof composition.brand === "string")));
}

export function previousAssumptionContext(saved?: SavedEstimate | null) {
  if (!saved) return "";
  return JSON.stringify(saved.estimate.items.map((item) => ({ name: item.name, assumption: item.assumption, clarification: item.clarification }))).slice(0, 6000);
}

export function readSavedEstimate(raw: string): SavedEstimate | null {
  try {
    const value = JSON.parse(raw);
    if (isNutritionInput(value?.input) && isNutritionEstimate(value?.estimate)) return value;
  } catch { /* A missing or invalid cached result can be recalculated. */ }
  return null;
}

export function sameInput(a: NutritionInput, b: NutritionInput) {
  return combineDiary(a.note, a.planned) === combineDiary(b.note, b.planned);
}

export function sumNutrition(items: FoodEstimate[]) {
  const totals: Nutrients = { calories: 0, protein: 0, carbs: 0, fat: 0 };
  let missing = 0;
  for (const item of items) {
    if (!item.nutrients || item.status === "unclear") {
      missing++;
      continue;
    }
    for (const key of Object.keys(totals) as (keyof Nutrients)[]) totals[key] += item.nutrients[key];
  }
  return { totals, missing, count: items.length };
}
