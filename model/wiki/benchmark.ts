const root = new URL("../", import.meta.url);

export async function benchmark(split: "train" | "dev" | "test", homophones: ReadonlyMap<string, string>,
  source = new URL(".corpus/sentences.tsv.gz", root)) {
  // The seeded error generation and denominator are unchanged from 697aef4.
  let state = 93745;
  function randomIndex(length: number) {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return Math.floor(length * (state / 2 ** 32));
  }
  const compressed = await Bun.file(source).bytes();
  const rows: Array<readonly [string, string]> = [];
  for (const row of new TextDecoder().decode(Bun.gunzipSync(compressed)).split("\n")) {
    if (!row.startsWith(split + "\t")) continue;
    const [, , sentence] = row.split("\t");
    if (sentence === undefined) continue;
    const positions = sentence.split("").flatMap((character, i) => {
      const group = homophones.get(character);
      return i > 0 && i + 1 < sentence.length && group
        && /[一-鿿]{3}/.test(sentence.slice(i - 1, i + 2)) ? [{ character, i, group }] : [];
    });
    rows.push([sentence, sentence]);
    if (!positions.length) continue;
    const { character, i, group } = positions[randomIndex(positions.length)]!;
    const choices = [...group.slice(0, 7)].filter(candidate => candidate !== character).slice(0, 6);
    const typo = choices[randomIndex(choices.length)]!;
    rows.push([sentence.slice(0, i) + typo + sentence.slice(i + 1), sentence]);
  }
  return rows;
}

export async function handwritten() {
  const held = await Bun.file(new URL("holdout.tsv", root)).text();
  return held.trim().split("\n").map(row => {
    const [text, target] = row.split("\t") as [string, string?];
    return [text, target ?? text] as const;
  });
}
