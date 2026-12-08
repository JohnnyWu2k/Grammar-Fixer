import { ZHUYIN_LEXICON } from "../data/zhuyin";
import { MISSPELLINGS } from "../data/english";
import { toKeys } from "../core/zhuyin-keys";
import type { Mode } from "../core/types";

export type ExampleKind = "english" | "zhuyin" | "mixed";
export type ExampleChoice = ExampleKind | "random";

export interface Example {
  text: string;
  kind: ExampleKind;
  mode: Mode;
}

// Each slot accepts only words with a compatible grammatical role and meaning.
const frames = [
  ["message", "Please read the WORD before you TIME."],
  ["address", "Can you check the delivery WORD before you TIME?"],
  ["tomorrow", "We can meet WORD if you have time to ACTION."],
  ["receive", "Did you WORD the notes we need to ACTION?"],
  ["separate", "Keep a WORD copy of the file you use to ACTION."],
  ["definitely", "I will WORD bring the documents when we ACTION."],
  ["grammar", "Let's check the WORD in the draft before we ACTION."],
  ["successful", "The trial was WORD. We can ACTION as planned."],
] as const;
const english = frames.flatMap(([word, frame]) =>
  Object.entries(MISSPELLINGS).filter(([, correction]) => correction === word).flatMap(([typo]) =>
    (frame.includes("TIME") ? ["leave", "head home", "go to lunch", "start work", "send the package", "leave the office", "finish packing", "take a break"]
      : ["review the plan", "prepare the report", "revise the outline", "discuss the proposal", "plan the workshop", "meet the team", "finish the project", "organize the meeting"])
      .map(phrase => frame.replace("WORD", typo).replace(/TIME|ACTION/, phrase))));

// Each group has coherent greetings and follow-up phrases. A group never
// combines unrelated clauses just to manufacture more variants.
const scenes = [
  {
    openings: ["ㄋㄧˇ ㄏㄠˇ", "ㄉㄚˋ ㄐㄧㄚ ㄏㄠˇ", "ㄋㄧㄣˊ ㄏㄠˇ"],
    replies: ["ㄐㄧㄣ ㄊㄧㄢ ㄊㄧㄢ ㄑㄧˋ ㄏㄣˇ ㄏㄠˇ", "ㄒㄧㄥˋ ㄏㄨㄟˋ", "ㄏㄠˇ ㄐㄧㄡˇ ㄅㄨˊ ㄐㄧㄢˋ"],
  },
  {
    openings: ["ㄅㄠˋ ㄑㄧㄢˋ", "ㄉㄨㄟˋ ㄅㄨˋ ㄑㄧˇ", "ㄅㄨˋ ㄏㄠˇ ㄧˋ ㄙ˙"],
    replies: ["ㄨㄛˇ ㄔˊ ㄉㄠˋ ㄌㄜ˙", "ㄨㄛˇ ㄎㄨㄞˋ ㄉㄠˋ ㄌㄜ˙", "ㄉㄥˇ ㄨㄛˇ ㄧˊ ㄒㄧㄚˋ"],
  },
  {
    openings: ["ㄒㄧㄝˋ ㄒㄧㄝ˙ ㄋㄧˇ", "ㄊㄞˋ ㄏㄠˇ ㄌㄜ˙", "ㄕㄡ ㄉㄠˋ ㄌㄜ˙"],
    replies: ["ㄒㄧㄣ ㄎㄨˇ ㄋㄧˇ ㄌㄜ˙", "ㄇㄟˊ ㄨㄣˋ ㄊㄧˊ", "ㄓㄣ ㄉㄜ˙ ㄏㄣˇ ㄅㄤˋ"],
  },
];
const spaced = (text: string) => text.split(" ").map(toKeys).join(" ");
const zhuyin = scenes.flatMap(({ openings, replies }) => openings.flatMap((opening) =>
  replies.flatMap((reply) => [
    `${toKeys(opening)}，${toKeys(reply)}。`,
    `${spaced(opening)}，${spaced(reply)}。`,
  ])));

const readings = new Map(ZHUYIN_LEXICON.trim().split("\n").map(line => {
  const [word, reading] = line.split("|");
  return [word!, reading!] as const;
}));
const mixedScenes = [
  ["抱歉", "我以經更新文件了。", ["i has teh new version ready.", "You will recieve the document shortly."]],
  ["你好", "我以經開啟專案。", ["The featre is ready for testing.", "i has an idea for the next udpate."]],
  ["謝謝", "這個工具因該能派上用場。", ["We will definately try it.", "Please share teh link with the team."]],
  ["大家好", "這是我整理的注音範例。", ["The grammer checker is ready.", "Please review teh example before class."]],
] as const;
const mixed = mixedScenes.flatMap(([word, sentence, lines]) => {
  const keys = toKeys(readings.get(word)!);
  return lines.flatMap((line) => [`${keys}，${sentence}\n${line}`, `${keys}！${sentence}\n${line}`]);
});

const pools: Record<ExampleKind, Example[]> = {
  english: english.map((text) => ({ text, kind: "english", mode: "english" })),
  zhuyin: zhuyin.map((text) => ({ text, kind: "zhuyin", mode: "zhuyin" })),
  mixed: mixed.map((text) => ({ text, kind: "mixed", mode: "auto" })),
};

export function createExampleGenerator(random = Math.random) {
  const bags = new Map<ExampleChoice, Example[]>();
  const recentFrames: string[] = [];
  const frameOf = (example: Example) => example.text.split(/[，！,]/)[0]!.replace(/\s/g, "").slice(0, 12);
  let last: string | undefined;
  return (choice: ExampleChoice): Example => {
    let bag = bags.get(choice);
    if (!bag?.length) {
      bag = choice === "random" ? Object.values(pools).flat() : [...pools[choice]];
      for (let i = bag.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [bag[i], bag[j]] = [bag[j]!, bag[i]!];
      }
      bags.set(choice, bag);
    }
    let index = bag.length - 1;
    if (choice === "random") {
      for (let i = index; i >= 0; i--) {
        if (!recentFrames.includes(frameOf(bag[i]!))) { index = i; break; }
      }
    }
    if (bag[index]?.text === last) {
      const alternative = bag.findIndex((example) => example.text !== last);
      if (alternative !== -1) index = alternative;
      else {
        // The last item overlaps a different category's most recent draw.
        bags.delete(choice);
        const spare = (choice === "random" ? Object.values(pools).flat() : pools[choice])
          .filter((example) => example.text !== last);
        const example = spare[Math.floor(random() * spare.length)]!;
        last = example.text;
        return example;
      }
    }
    const example = bag.splice(index, 1)[0]!;
    recentFrames.push(frameOf(example));
    if (recentFrames.length > 5) recentFrames.shift();
    last = example.text;
    return example;
  };
}
