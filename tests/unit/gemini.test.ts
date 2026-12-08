import { expect, test } from "bun:test";
import { analyze } from "../../src/core/analyze";
import { applyEdits } from "../../src/core/edits";
import { geminiSuggestions, restoreZhuyinKeys } from "../../src/core/gemini-edits";
import { DriveAuthorizationError, driveVault } from "../../src/ui/drive-vault";
import { MODELS, repairText } from "../../src/ui/gemini";

test("repair sends the key in a header, excludes thoughts and rejects truncated results", async () => {
  const original = globalThis.fetch;
  let finishReason = "STOP";
  try {
    globalThis.fetch = (async (url, options) => {
      expect(String(url)).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent");
      expect(new Headers(options?.headers).get("x-goog-api-key")).toBe("dummy-key");
      expect(String(options?.body)).not.toContain("dummy-key");
      expect(JSON.parse(String(options?.body)).contents[0].parts[0].text).toBe("teh");
      return Response.json({ candidates: [{ finishReason, content: { parts: [
        { thought: true, text: "thought" }, { text: "the" },
      ] } }] });
    }) as typeof fetch;
    const send = () => repairText("teh", MODELS[0], "dummy-key", new AbortController().signal);
    expect(await send()).toBe("the");
    finishReason = "MAX_TOKENS";
    await expect(send()).rejects.toThrow("完整");
  } finally {
    globalThis.fetch = original;
  }
});

test("a custom command is sent as the system instruction for that request only", async () => {
  const original = globalThis.fetch;
  const instruction = "Translate the draft to French.";
  const prompts: string[] = [];
  try {
    globalThis.fetch = (async (_url, options) => {
      const request = JSON.parse(String(options?.body));
      prompts.push(request.systemInstruction.parts[0].text);
      expect(request.contents).toEqual([{ role: "user", parts: [{ text: "Hello!" }] }]);
      return Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "Bonjour !" }] } }] });
    }) as typeof fetch;
    const signal = new AbortController().signal;
    expect(await repairText("Hello!", MODELS[0], "dummy-key", signal, [], instruction)).toBe("Bonjour !");
    await repairText("Hello!", MODELS[0], "dummy-key", signal);
    expect(prompts[0]).toStartWith(instruction);
    expect(prompts[1]).toStartWith("Proofread the user's text.");
    expect(prompts[1]).not.toContain(instruction);
  } finally {
    globalThis.fetch = original;
  }
});

test("Drive saves, updates, retrieves and deletes the key in appDataFolder", async () => {
  const original = globalThis.fetch;
  let record: string | undefined;
  let expired = false;
  try {
    globalThis.fetch = (async (input, options) => {
      const url = new URL(String(input));
      expect(url.origin).toBe("https://www.googleapis.com");
      expect(url.href).not.toContain("dummy");
      expect(new Headers(options?.headers).get("Authorization")).toBe("Bearer dummy-token");
      if (expired) return new Response(null, { status: 401 });
      if (url.searchParams.has("spaces")) {
        expect(url.searchParams.get("spaces")).toBe("appDataFolder");
        return Response.json({ files: record ? [{ id: "file" }] : [] });
      }
      if (options?.method === "POST") {
        const parts = String(options.body).split("\r\n");
        expect(JSON.parse(parts[3]!).parents).toEqual(["appDataFolder"]);
        record = parts[7];
      } else if (options?.method === "PATCH") record = String(options.body);
      else if (options?.method === "DELETE") record = undefined;
      return new Response(record);
    }) as typeof fetch;
    const vault = driveVault("dummy-token", new AbortController().signal);
    await vault.save("dummy-key");
    expect(await vault.read()).toBe("dummy-key");
    await vault.save("updated-dummy-key");
    expect(await vault.read()).toBe("updated-dummy-key");
    await vault.remove();
    await expect(vault.read()).rejects.toThrow("尚未儲存");
    expired = true;
    await expect(vault.read()).rejects.toBeInstanceOf(DriveAuthorizationError);
  } finally {
    globalThis.fetch = original;
  }
});

test("AI preprocessing sends recovered Zhuyin symbols while preserving English and protected text", () => {
  const text = "Hello 1l4fu04，`1l4fu04`";
  expect(restoreZhuyinKeys(text, analyze(text).suggestions)).toBe("Hello ㄅㄠˋㄑㄧㄢˋ，`1l4fu04`");
});

test("AI output becomes separate edits with rule-backed confidence and Unicode offsets", () => {
  const text = "Teh cat 😺 goes very fast.";
  const corrected = "The cat 🐈 goes fast!";
  const suggestions = geminiSuggestions(text, corrected, analyze(text).suggestions);
  expect(suggestions[0]).toMatchObject({ original: "Teh", replacements: ["The"], confidence: "high" });
  expect(suggestions.find(({ original }) => original === "😺")).toMatchObject({
    start: 8, end: 10, replacements: ["🐈"], confidence: "medium",
  });
  expect(applyEdits(text, suggestions.map(({ start, end, original, replacements }) =>
    ({ start, end, original, replacement: replacements[0]! })))).toBe(corrected);
  expect(geminiSuggestions(text, text, [])).toEqual([]);
});
