import { analyze } from "../src/core/analyze";
import { homophoneSuggestions } from "../src/core/homophone";
import { isProtected, overlaps, protectedRanges } from "../src/core/protected";
import { applyEdits } from "../src/core/edits";

const rows = (await Bun.file(new URL("holdout.tsv", import.meta.url)).text()).trim().split("\n");
for (const version of ["rules", "v1", "v2"]) {
  let hits = 0, misses = 0, falseClean = 0, extra = 0, clean = 0;
  const missed = [], alarms = [];
  for (const row of rows) {
    const [input, target = input] = row.split("\t") as [string, string?];
    const drafts = analyze(input, { mode: "auto", spacing: false, homophoneModel: version === "v2" }).suggestions;
    if (version === "v1") for (const draft of homophoneSuggestions(input)) {
      if (!isProtected(draft, protectedRanges(input)) && !drafts.some(s => overlaps(s, draft)))
        drafts.push({ ...draft, original: input.slice(draft.start, draft.end), id: "" });
    }
    const changes = drafts.map(d => applyEdits(input,[{ ...d, replacement: d.replacements[0]! }]));
    if (input === target) {
      clean++;
      if (changes.length) { falseClean++; alarms.push(input); }
    } else {
      if (changes.includes(target)) hits++;
      else { misses++; missed.push(input); }
      extra += changes.filter(change => change !== target).length;
    }
  }
  console.log(JSON.stringify({version,hits,misses,clean,falseClean,extra,missed,alarms}));
}
