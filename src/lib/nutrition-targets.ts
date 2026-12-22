import type { Nutrients } from "./nutrition";

export type DailyTargets = { enabled: boolean } & Record<keyof Nutrients, number | null>;

export const emptyTargets: DailyTargets = { enabled: false, calories: null, protein: null, carbs: null, fat: null };

export const targetFields = ["calories", "protein", "carbs", "fat"] as const;

export function isDailyTargets(value: unknown): value is DailyTargets {
  if (!value || typeof value !== "object") return false;
  const targets = value as DailyTargets;
  return typeof targets.enabled === "boolean" && targetFields.every((field) => targets[field] === null || (typeof targets[field] === "number" && Number.isFinite(targets[field]) && targets[field] > 0)) &&
    (!targets.enabled || targetFields.some((field) => targets[field] !== null));
}
