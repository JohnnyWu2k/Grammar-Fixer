import { expect, spyOn, test } from "bun:test";
import { analyzeInBrowser } from "../../src/core/analyze-in-browser";

test("model assets load only after opt-in; unavailable assets keep rule-based results", async () => {
  const dictionary = Bun.file(new URL("../../src/data/mcbopomofo.generated.txt", import.meta.url));
  const requests: URL[] = [];
  const mockFetch = Object.assign(async (input: Parameters<typeof globalThis.fetch>[0]) => {
    if (!(input instanceof URL)) throw Error("Expected a static asset URL");
    requests.push(input);
    return input.pathname.endsWith("/mcbopomofo.generated.txt")
      ? new Response(dictionary) : new Response(null, { status: 503 });
  }, { preconnect: globalThis.fetch.preconnect });
  const fetch = spyOn(globalThis, "fetch").mockImplementation(mockFetch);
  const text = "🚲安裝y94 e9 ru上。 The company had open a branch in London.";
  const options = { mode: "auto", spacing: false } as const;
  try {
    const baseline = await analyzeInBrowser(text, options);
    expect(baseline.suggestions.some(item => item.category === "zhuyin")).toBe(true);
    expect(requests.map(url => url.pathname.split("/").at(-1))).toEqual(["mcbopomofo.generated.txt"]);

    const result = await analyzeInBrowser(text, {
      ...options, homophoneModel: true, zhuyinModel: true, englishModel: true,
    });
    expect(result).toEqual(baseline);
    expect(requests.map(url => url.pathname.split("/").at(-1)).sort()).toEqual([
      "english-context.bin", "mcbopomofo.generated.txt", "wiki-context.bin", "zhuyin-fourgrams.bin",
    ]);
    expect(requests.every(url => url.search === "" && url.hash === "")).toBe(true);
  } finally {
    fetch.mockRestore();
  }
});
