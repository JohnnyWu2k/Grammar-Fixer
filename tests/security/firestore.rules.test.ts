import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  updateDoc,
} from "firebase/firestore";

let environment: RulesTestEnvironment | undefined;

beforeAll(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    throw new Error("Run with `bun run test:rules` to use the local emulator.");
  }

  environment = await initializeTestEnvironment({
    projectId: "demo-grammar-fixer",
    firestore: {
      rules: await readFile(
        new URL("../../firestore.rules", import.meta.url),
        "utf8",
      ),
    },
  });

  await environment.clearFirestore();
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "notes/existing"), { text: "private" });
    await setDoc(doc(context.firestore(), "notes/existing/revisions/original"), {
      text: "private",
    });
  });
}, 30_000);

afterAll(async () => {
  await environment?.cleanup();
}, 15_000);

describe.each(["anonymous", "authenticated"] as const)("%s client", (identity) => {
  const database = () => {
    if (!environment) {
      throw new Error("Security test environment is not initialized.");
    }

    return identity === "anonymous"
      ? environment.unauthenticatedContext().firestore()
      : environment.authenticatedContext("test-user").firestore();
  };

  test("cannot read a document", async () => {
    await assertFails(getDoc(doc(database(), "notes/existing")));
  });

  test("cannot list a collection", async () => {
    await assertFails(getDocs(collection(database(), "notes")));
  });

  test("cannot create a document", async () => {
    await assertFails(setDoc(doc(database(), "notes/new"), { text: "new" }));
  });

  test("cannot update a document", async () => {
    await assertFails(
      updateDoc(doc(database(), "notes/existing"), { text: "changed" }),
    );
  });

  test("cannot delete a document", async () => {
    await assertFails(deleteDoc(doc(database(), "notes/existing")));
  });

  test("cannot read nested documents", async () => {
    await assertFails(
      getDoc(doc(database(), "notes/existing/revisions/original")),
    );
  });
});

test("correction records require opt-in and only their owner can access them", async () => {
  const owner = environment!.authenticatedContext("memory-owner").firestore();
  const settings = doc(owner, "users/memory-owner");
  const records = collection(settings, "corrections");
  const record = doc(records, "one");
  const correction = { before: "在", after: "再", left: "請", right: "試一次", source: "manual",
    createdAt: serverTimestamp() };
  await assertFails(setDoc(record, correction));
  await assertSucceeds(setDoc(settings, { rememberCorrections: true }));
  await assertSucceeds(setDoc(record, correction));
  await assertSucceeds(setDoc(doc(records, "undo"), { ...correction, source: "reverted" }));
  await assertSucceeds(getDocs(records));
  await assertFails(setDoc(doc(records, "raw"), { ...correction, before: "這是一段不應被保存的長篇原文".repeat(5) }));
  await assertFails(updateDoc(record, { after: "別" }));
  for (const context of [environment!.unauthenticatedContext(), environment!.authenticatedContext("other-user")]) {
    const other = collection(context.firestore(), "users/memory-owner/corrections");
    await assertFails(getDocs(other));
    await assertFails(getDoc(doc(other, "one")));
    await assertFails(setDoc(doc(other, "two"), correction));
    await assertFails(deleteDoc(doc(other, "one")));
  }
  await assertSucceeds(updateDoc(settings, { rememberCorrections: false }));
  await assertFails(setDoc(doc(records, "two"), correction));
  await assertSucceeds(deleteDoc(record));
});

describe("private preferences", () => {
  const reading = "ㄑㄩㄢˊ ㄌㄧˋ";

  test("owner can merge settings and replace or delete a candidate preference", async () => {
    const db = environment!.authenticatedContext("owner").firestore();
    const settings = doc(db, "users/owner");
    const candidates = collection(settings, "candidatePreferences");
    const candidate = doc(candidates, reading);
    await assertSucceeds(setDoc(settings, { mode: "zhuyin" }, { merge: true }));
    await assertSucceeds(setDoc(settings, { spacing: true }, { merge: true }));
    expect((await assertSucceeds(getDoc(settings))).data()).toEqual({ mode: "zhuyin", spacing: true });
    await assertSucceeds(setDoc(candidate, { word: "權利" }));
    await assertSucceeds(setDoc(candidate, { word: "權力" }));
    expect((await assertSucceeds(getDocs(candidates))).docs.map((item) => item.data())).toEqual([{ word: "權力" }]);
    await assertSucceeds(deleteDoc(candidate));
    expect((await assertSucceeds(getDocs(candidates))).empty).toBe(true);
    await assertFails(getDocs(collection(db, "users")));
  });

  test("guests and other accounts cannot see or change another user's preferences", async () => {
    await environment!.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(doc(db, "users/private-user"), { mode: "auto" });
      await setDoc(doc(db, "users", "private-user", "candidatePreferences", reading), { word: "權利" });
    });
    for (const context of [environment!.unauthenticatedContext(), environment!.authenticatedContext("other")]) {
      const settings = doc(context.firestore(), "users/private-user");
      const candidates = collection(settings, "candidatePreferences");
      const candidate = doc(candidates, reading);
      await assertFails(getDoc(settings));
      await assertFails(setDoc(settings, { mode: "english" }));
      await assertFails(getDocs(candidates));
      await assertFails(getDoc(candidate));
      await assertFails(setDoc(candidate, { word: "權力" }));
      await assertFails(deleteDoc(candidate));
    }
  });

  test("preferences reject arbitrary fields, editor text, and invalid candidates", async () => {
    const db = environment!.authenticatedContext("invalid-data").firestore();
    const settings = doc(db, "users/invalid-data");
    const candidates = collection(settings, "candidatePreferences");
    await assertFails(setDoc(settings, { mode: "mixed" }));
    await assertFails(setDoc(settings, { spacing: "true" }));
    await assertFails(setDoc(settings, { mode: "auto", text: "draft" }));
    await assertFails(setDoc(doc(candidates, "raw-keys"), { word: "權力" }));
    await assertFails(setDoc(doc(candidates, reading), { word: "not Han" }));
    await assertFails(setDoc(doc(candidates, reading), { word: "權力", text: "draft" }));
  });
});

test("Gemini commands have three private slots per account", async () => {
  const owner = environment!.authenticatedContext("command-owner").firestore();
  const slots = collection(owner, "users/command-owner/geminiCommands");
  const command = { instruction: "請將全文改寫成條列。\n保留專有名詞。" };
  for (const slot of ["1", "2", "3"]) await assertSucceeds(setDoc(doc(slots, slot), command));
  await assertFails(setDoc(doc(slots, "4"), command));
  await assertFails(setDoc(doc(slots, "1"), { instruction: "" }));
  await assertFails(setDoc(doc(slots, "1"), { instruction: "a".repeat(4001) }));
  await assertFails(setDoc(doc(slots, "1"), { ...command, draft: "private draft" }));
  await assertSucceeds(setDoc(doc(slots, "2"), { instruction: "翻成英文。" }));
  for (const context of [environment!.unauthenticatedContext(), environment!.authenticatedContext("other-user")]) {
    const other = collection(context.firestore(), slots.path);
    await assertFails(getDocs(other));
    await assertFails(getDoc(doc(other, "1")));
    await assertFails(setDoc(doc(other, "1"), command));
    await assertFails(deleteDoc(doc(other, "1")));
  }
  await assertSucceeds(deleteDoc(doc(slots, "1")));
  expect((await assertSucceeds(getDocs(slots))).docs.map((slot) => slot.id)).toEqual(["2", "3"]);
});
