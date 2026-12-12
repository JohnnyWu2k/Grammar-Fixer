import { readWikiModel } from "../../src/core/wiki-context";
import { analyze } from "../../src/core/analyze";
import { applyEdits } from "../../src/core/edits";
import { benchmark } from "../wiki/benchmark";

const m = readWikiModel(await Bun.file("src/data/wiki-context.bin").arrayBuffer());
const input = await Bun.file(process.argv[2]!).text();
if (Bun.CryptoHasher.hash("sha256", input,"hex") !== "5b5ece99de3285d79e45e121a039e8a7fa26d913d6609b10a775b646fe01053e") throw Error("Wrong frozen set");
const options = {mode:"auto", spacing:false, homophoneModel:true} as const;

// Calibrate a linear-only baseline using the same development budgets.
const rows = await benchmark("dev",m.homophones);
const budgets = Array.from({length:81},(_,i)=>({threshold:i/20,clean:0,extra:0,hits:0}));
for (const [s,t] of rows) {
  const edits = analyze(s,{mode:"auto",spacing:false}).suggestions;
  const candidates = [...m.rankHomophones(s)];
  for (const b of budgets) {
    const choices=candidates.filter(c=>c.score>=b.threshold);
    if (s===t) {
      if (edits.length || choices.length) b.clean++;
    } else {
      const correct=choices.some(c=>s.slice(0,c.start)+c.replacement+s.slice(c.start+1)===t);
      b.extra+=choices.length-Number(correct)+edits.length;
      b.hits+=Number(correct);
    }
  }
}
const baseline=budgets.find(b=>b.clean<=130 && b.extra<=198)!;
function* linear(text:string) {
  for(const c of m.rankHomophones(text)) if(c.score>=baseline.threshold)
    yield {start:c.start,end:c.start+1,replacements:[c.replacement],category:"chinese" as const,
      reviewOnly:true,confidence:"medium" as const,message:"linear"};
}
console.log(JSON.stringify(baseline));
for(const [name,run] of [["linear",linear],["trees",m.suggest]] as const){
  let first=0, any=0, errors=0, flagged=0, correctOnly=0, clean=0;
  for (const [s,t] of JSON.parse(input)) {
    const edits=analyze(s,options,run).suggestions;
    if (s===t) {
      clean++;
      flagged+=Number(edits.length>0);
    } else {
      errors++;
      const fixes=edits.map(e=>applyEdits(s,[{...e,replacement:e.replacements[0]!}])===t);
      first+=Number(!!fixes[0]);
      any+=Number(fixes.includes(true));
      correctOnly+=Number(fixes.length===1 && fixes[0]);
    }
  }
  console.log(JSON.stringify({name,first,any,errors,correctOnly,flagged,clean}));
}
