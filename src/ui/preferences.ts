import type { AnalysisOptions, Mode, Suggestion } from "../core/types";

export interface Preferences {
  settings: Partial<AnalysisOptions>;
  candidates: ReadonlyMap<string, string>;
}

export const EMPTY_PREFERENCES: Preferences = { settings: {}, candidates: new Map() };
export const PREFERENCES_KEY = "grammend.preferences.v1";

export function isMode(value: unknown): value is Mode {
  return value === "auto" || value === "english" || value === "zhuyin";
}

export function readSettings(data: unknown): Partial<AnalysisOptions> {
  const settings: Partial<AnalysisOptions> = {};
  if (data && typeof data === "object") {
    if ("mode" in data && isMode(data.mode)) settings.mode = data.mode;
    if ("spacing" in data && typeof data.spacing === "boolean") settings.spacing = data.spacing;
  }
  return settings;
}

export function isCandidateReading(value: unknown): value is string {
  return typeof value === "string" && /^[ㄅ-ㄩ]{1,3}[ˊˇˋ˙]?( [ㄅ-ㄩ]{1,3}[ˊˇˋ˙]?){0,7}$/u.test(value);
}

export function isCandidateWord(value: unknown): value is string {
  return typeof value === "string" && /^\p{Script=Han}{1,8}$/u.test(value);
}

export function candidateReading(suggestion: Suggestion, word: string): string | undefined {
  const reading = suggestion.candidateReadings?.[word];
  if (isCandidateReading(reading) && isCandidateWord(word)) return reading;
}

export function rankCandidates(suggestion: Suggestion, preferences: ReadonlyMap<string, string>): Suggestion {
  if (!preferences.size || suggestion.replacements.length < 2 || !suggestion.candidateReadings) return suggestion;
  const preferred: string[] = [];
  const remaining: string[] = [];
  for (const word of suggestion.replacements) {
    const reading = candidateReading(suggestion, word);
    if (reading !== undefined && preferences.get(reading) === word) preferred.push(word);
    else remaining.push(word);
  }
  return preferred.length ? { ...suggestion, replacements: [...preferred, ...remaining] } : suggestion;
}

export function readGuestPreferences(): Preferences {
  try {
    const data: { settings?: unknown; candidates?: Record<string, unknown> } =
      JSON.parse(localStorage.getItem(PREFERENCES_KEY) ?? "{}");
    const candidates = new Map<string, string>();
    for (const [reading, word] of Object.entries(data.candidates ?? {})) {
      if (isCandidateReading(reading) && isCandidateWord(word)) candidates.set(reading, word);
    }
    return { settings: readSettings(data.settings), candidates };
  } catch {
    return EMPTY_PREFERENCES;
  }
}

export function storeGuestPreferences(preferences: Preferences): void {
  localStorage.setItem(PREFERENCES_KEY, JSON.stringify({
    settings: preferences.settings, candidates: Object.fromEntries(preferences.candidates),
  }));
}
