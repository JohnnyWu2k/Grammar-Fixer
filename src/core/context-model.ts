import model from "../data/context-model.json";
import type { Suggestion } from "./types";

const weights = Int8Array.from(atob(model.weights), char => char.charCodeAt(0));
const anchors: Readonly<Record<string, Readonly<Record<string, string[]>>>> = model.anchors;
const encoder = new TextEncoder();
const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let i = 0; i < 8; i++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  return value;
});

function score(left: string, token: string, right: string) {
  let sum = 0;
  for (const feature of [token, left.slice(-1) + "|" + token, token + "|" + right.slice(0, 1),
    left + "|" + token, token + "|" + right, left.slice(-1) + "|" + token + "|" + right.slice(0, 1)]) {
    let crc = -1;
    for (const byte of encoder.encode(feature)) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255]!;
    sum += weights[(~crc) & 65535]!;
  }
  return sum * model.scale;
}

export function* contextSuggestions(text: string): Generator<Omit<Suggestion, "id" | "original">> {
  for (let start = 0; start < text.length; start++) {
    const original = text[start]!;
    const choices = anchors[original];
    if (!choices) continue;
    const left = text.slice(Math.max(0, start - 2), start);
    const right = text.slice(start + 1, start + 3);
    const candidates = Object.entries(choices).filter(([candidate, cues]) => {
      const before = cues.includes("L" + left.slice(-1));
      const after = cues.includes("R" + right);
      // Require bilateral evidence outside the explicitly supervised 再／在 pair.
      return "在再".includes(original) && "在再".includes(candidate) ? before || after : before && after;
    });
    if (candidates.length !== 1) continue;
    const replacement = candidates[0]![0];
    if (score(left, replacement, right) - score(left, original, right) < 2.2) continue;
    yield { start, end: start + 1, category: "chinese", replacements: [replacement], confidence: "medium",
      reviewOnly: true, message: "本機模型依前後文建議用字，請確認原意。" };
  }
}
