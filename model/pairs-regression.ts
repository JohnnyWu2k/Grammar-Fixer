import { analyze } from "../src/core/analyze";
import { CHINESE_FIXED_TYPOS, CHINESE_TYPOS } from "../src/data/chinese";
import { MISSPELLINGS } from "../src/data/english";
import { applyEdits } from "../src/core/edits";
for (const [group, rows] of [["fixed",CHINESE_FIXED_TYPOS],["phrases",CHINESE_TYPOS],
  ["spelling",Object.entries(MISSPELLINGS)]] as const) {
  const misses = [], alarms = [];
  for (const [a,b] of rows) {
    function suggestions(s: string) {
      return analyze(s,{mode:group === "spelling" ? "english" : "auto", spacing:false,homophoneModel:true}).suggestions;
    }
    const edits = suggestions(a);
    if (applyEdits(a,edits.map(d=>({...d,replacement:d.replacements[0]!}))) !== b) misses.push([a,b]);
    if (suggestions(b).length) alarms.push(b);
  }
  console.log({group,total:rows.length,misses,alarms});
  if (misses.length || alarms.length) process.exitCode = 1;
}
