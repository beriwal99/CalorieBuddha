import { normalizeSearchCharacters, romanizeDevanagari } from "./script-search";

export type MemoryKind = "meal" | "label" | "measurement";
export type MemoryVersion = {
  memory_id: string;
  version: number;
  kind: MemoryKind;
  name: string;
  aliases: string[];
  content: string;
  created_at: string;
};
export type MemorySuggestion = {
  kind: MemoryKind;
  name: string;
  aliases: string[];
  content: string;
  memory_id: string | null;
};

export function isMemorySuggestion(value: unknown): value is MemorySuggestion {
  if (!value || typeof value !== "object") return false;
  const suggestion = value as MemorySuggestion;
  return ["meal", "label", "measurement"].includes(suggestion.kind) &&
    typeof suggestion.name === "string" && !!suggestion.name.trim() && suggestion.name.length <= 200 &&
    Array.isArray(suggestion.aliases) && suggestion.aliases.length <= 15 && suggestion.aliases.every((alias) => typeof alias === "string" && alias.length <= 200) &&
    typeof suggestion.content === "string" && !!suggestion.content.trim() && suggestion.content.length <= 12000 &&
    (suggestion.memory_id === null || typeof suggestion.memory_id === "string");
}

export const usualShakeId = "b6bd10e4-23aa-4fef-9ea5-6c1eaf72a306";
export const legacyLabelId = "b6bd10e4-23aa-4fef-9ea5-6c1eaf72a307";
const ignored = new Set("a an the my our your i it is are was have has had to of for with and or in on about approx approximately around standard size one two three g gm grams gram kg ml litre liter cup serving servings scoop kcal calories protein carbs carbohydrate fat nutrient nutrition label per contains holds made from after removed during usual regular saved recipe product food meal large small medium brand unflavoured plain home homemade family ghar gharwala hamare hamara humare humara mere mera meri hamesha bana hua".split(" "));

function normalize(text: string, script: "romanized" | "original" = "romanized") {
  const value = script === "romanized" ? romanizeDevanagari(text) : normalizeSearchCharacters(text);
  return value.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim()
    .replace(/\b(?:bhar|bharke|bhaar)\s*(?:paet|pet|pait|peit)\b|\b(?:paet|pet|pait|peit)\s*bharke\b/g, "bhar pet")
    .replace(/\b(?:pohaa|pohe)\b/g, "poha")
    .replace(/\b(?:katorii|katoris|katoriyaa|katoriyan)\b/g, "katori");
}

function termsFromNormalized(text: string, measurement: boolean) {
  return new Set(text.split(/\s+/).map((word) => word.replace(/^(katori|bowl|cup|scoop|glass)s$/, "$1"))
    .filter((word) => word.length > 2 && (!ignored.has(word) || (measurement && ["cup", "scoop", "glass"].includes(word))) && !/^\p{N}/u.test(word)));
}

export function searchTerms(text: string, measurement = false, script: "romanized" | "original" = "romanized") {
  return termsFromNormalized(normalize(text, script), measurement);
}

export function memoryName(memory: Pick<MemoryVersion, "name" | "content">) {
  if (memory.name.trim()) return memory.name.trim();
  const subject = memory.content.trim().split(/[:\n]|[.!?](?:\s|$)|\b(?:holds?|contains?|is made|is prepared)\b/i)[0].trim();
  const title = (subject || memory.content.trim()).replace(/\s+/g, " ");
  const words = title.split(/\s+/);
  let preview = "";
  for (const word of words) {
    if (!preview && word.length > 48) { preview = word.slice(0, 48); break; }
    if (preview && `${preview} ${word}`.length > 48) break;
    preview = preview ? `${preview} ${word}` : word;
  }
  return preview.charAt(0).toUpperCase() + preview.slice(1) + (preview.length < title.length ? "…" : "");
}

export function latestMemories(versions: MemoryVersion[]) {
  const current = new Map<string, MemoryVersion>();
  for (const version of versions) {
    const previous = current.get(version.memory_id);
    if (!previous || previous.version < version.version) current.set(version.memory_id, version);
  }
  return Array.from(current.values());
}

function memoryQuery(text: string) {
  const normalized = normalize(text);
  return {
    phrase: ` ${normalized} `,
    words: termsFromNormalized(normalized, false),
    measurementWords: termsFromNormalized(normalized, true),
  };
}

function relevance(memory: MemoryVersion, query: ReturnType<typeof memoryQuery>) {
  const phrases = [memory.name, ...memory.aliases].map((phrase) => normalize(phrase)).filter(Boolean);
  if (phrases.some((phrase) => query.phrase.includes(` ${phrase} `))) return 10;
  const queryWords = memory.kind === "measurement" ? query.measurementWords : query.words;
  const subject = memory.name || memory.content.split(/\b(?:holds?|contains?|has|is|per|with)\b|[:;\n]/i)[0];
  const subjectWords = searchTerms([subject, ...memory.aliases].join(" "), memory.kind === "measurement");
  const overlap = [...subjectWords].filter((word) => queryWords.has(word));
  if (memory.kind === "measurement" && overlap.length) return 6 + overlap.length;
  if (overlap.length >= 2) return 4 + overlap.length;
  if (memory.kind === "meal" && overlap.length && /\b(?:my|usual|regular|saved|mera|meri|mere|hamara|hamare|humara|ghar|gharwala|roz|hamesha|apna|apni)\b/.test(query.phrase)) return 4;
  if (memory.kind === "label" && overlap.length && overlap[0] === [...subjectWords][0]) return 4;
  if (subjectWords.size === 1 && overlap.length === 1) return 5;
  return 0;
}

// Larger collections use the existing relevance filter to bound the model input.
export function estimationMemories(note: string, versions: MemoryVersion[]) {
  const current = latestMemories(versions);
  if (current.length <= 60 && JSON.stringify(current).length <= 30_000) return current;
  return relevantMemories(note, current);
}

export function relevantMemories(note: string, versions: MemoryVersion[]) {
  const current = latestMemories(versions);
  const query = memoryQuery(note);
  const direct = current.map((memory) => ({ memory, score: relevance(memory, query) }))
    .filter(({ score }) => score > 0).sort((a, b) => b.score - a.score);
  const mealQuery = memoryQuery(direct.filter(({ memory }) => memory.kind === "meal").map(({ memory }) => memory.content).join("\n"));
  const selected = new Map(direct.map(({ memory }) => [memory.memory_id, memory]));
  for (const memory of current) {
    if (memory.kind === "label" && !selected.has(memory.memory_id) && relevance(memory, mealQuery)) selected.set(memory.memory_id, memory);
  }
  // Preserve complete references, with a hard bound on the amount of text sent per request.
  const result: MemoryVersion[] = [];
  let length = 0;
  for (const memory of selected.values()) {
    const size = JSON.stringify(memory).length;
    if (result.length >= 12 || length + size > 30_000) continue;
    result.push(memory);
    length += size;
  }
  return result;
}

export function isMemoryVersion(value: unknown): value is MemoryVersion {
  if (!value || typeof value !== "object") return false;
  const memory = value as MemoryVersion;
  return typeof memory.memory_id === "string" && Number.isSafeInteger(memory.version) && memory.version > 0 &&
    ["meal", "label", "measurement"].includes(memory.kind) && typeof memory.name === "string" && memory.name.length <= 200 &&
    Array.isArray(memory.aliases) && memory.aliases.every((alias) => typeof alias === "string") &&
    typeof memory.content === "string" && memory.content.trim().length > 0 && memory.content.length <= 12_000 && typeof memory.created_at === "string";
}
