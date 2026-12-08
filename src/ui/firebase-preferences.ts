import type { FirebaseApp } from "firebase/app";
import {
  collection, connectFirestoreEmulator, deleteDoc, doc, getFirestore, limit, onSnapshot, orderBy,
  query, runTransaction, serverTimestamp, setDoc, writeBatch,
  type SnapshotMetadata,
} from "firebase/firestore";
import type { AnalysisOptions } from "../core/types";
import { readCorrection, type Correction, type SavedCorrection } from "../core/correction-memory";
import {
  EMPTY_PREFERENCES, isCandidateReading, isCandidateWord, readSettings, type Preferences,
} from "./preferences";

interface SyncState {
  loading: boolean;
  fromCache: boolean;
}

export interface CloudPreferences {
  watch: (updated: (preferences: Preferences, state: SyncState) => void, failed: () => void) => () => void;
  saveSettings: (settings: Partial<AnalysisOptions>) => Promise<void>;
  setCandidates: (changes: ReadonlyMap<string, string | undefined>) => Promise<void>;
  watchCorrections: (updated: (enabled: boolean, records: readonly SavedCorrection[]) => void,
    failed: () => void) => () => void;
  setCorrectionMemory: (enabled: boolean) => Promise<void>;
  saveCorrections: (records: readonly Correction[]) => Promise<void>;
  deleteCorrection: (id: string) => Promise<void>;
  watchGeminiCommands: (updated: (commands: string[]) => void, failed: () => void) => () => void;
  saveGeminiCommand: (index: number, instruction: string) => Promise<void>;
  importGeminiCommands: (commands: readonly string[]) => Promise<void>;
}

export function createPreferencesStore(app: FirebaseApp, emulated: boolean): (uid: string) => CloudPreferences {
  const database = getFirestore(app);
  if (emulated) connectFirestoreEmulator(database, "127.0.0.1", 8080);
  return (uid) => {
    const settingsDoc = doc(database, "users", uid);
    const candidatesCollection = collection(settingsDoc, "candidatePreferences");
    const corrections = collection(settingsDoc, "corrections");
    const commandCollection = collection(settingsDoc, "geminiCommands");
    const commandSlots = ["1", "2", "3"].map((id) => doc(commandCollection, id));
    return {
      watch(updated, failed) {
        let preferences = EMPTY_PREFERENCES;
        const states = new Map<string, SnapshotMetadata>();
        const publish = () => {
          const metadata = [...states.values()];
          updated(preferences, {
            loading: states.size < 2,
            fromCache: metadata.some((state) => state.fromCache),
          });
        };
        const stopSettings = onSnapshot(settingsDoc, { includeMetadataChanges: true }, (snapshot) => {
          preferences = { ...preferences, settings: readSettings(snapshot.data()) };
          states.set("settings", snapshot.metadata);
          publish();
        }, failed);
        const stopCandidates = onSnapshot(candidatesCollection, { includeMetadataChanges: true }, (snapshot) => {
          const candidates = new Map<string, string>();
          for (const item of snapshot.docs) {
            const { word } = item.data();
            if (isCandidateReading(item.id) && isCandidateWord(word)) candidates.set(item.id, word);
          }
          preferences = { ...preferences, candidates };
          states.set("candidates", snapshot.metadata);
          publish();
        }, failed);
        return () => {
          stopSettings();
          stopCandidates();
        };
      },
      saveSettings: (settings) => setDoc(settingsDoc, settings, { merge: true }),
      setCandidates(changes) {
        const batch = writeBatch(database);
        for (const [reading, word] of changes) {
          const preference = doc(candidatesCollection, reading);
          if (word === undefined) batch.delete(preference);
          else batch.set(preference, { word });
        }
        return batch.commit();
      },
      watchCorrections(updated, failed) {
        let enabled = false;
        let settingsReady = false;
        let records: SavedCorrection[] | undefined;
        const publish = () => {
          if (settingsReady && records) updated(enabled, records);
        };
        const stopSettings = onSnapshot(settingsDoc, (snapshot) => {
          enabled = snapshot.data()?.rememberCorrections === true;
          settingsReady = true;
          publish();
        }, failed);
        const stopRecords = onSnapshot(query(corrections, orderBy("createdAt", "desc"), limit(100)), (snapshot) => {
          records = snapshot.docs.flatMap((entry) => {
            const record = readCorrection(entry.data());
            return record ? [{ id: entry.id, ...record }] : [];
          });
          publish();
        }, failed);
        return () => {
          stopSettings();
          stopRecords();
        };
      },
      setCorrectionMemory: (enabled) => setDoc(settingsDoc, { rememberCorrections: enabled }, { merge: true }),
      saveCorrections(records) {
        // Gemini diffs are bounded, but keep each commit within the Firestore batch limit.
        const chunks = [];
        for (let offset = 0; offset < records.length; offset += 400) {
          const batch = writeBatch(database);
          for (const record of records.slice(offset, offset + 400)) {
            batch.set(doc(corrections), { ...record, createdAt: serverTimestamp() });
          }
          chunks.push(batch.commit());
        }
        return Promise.all(chunks).then(() => undefined);
      },
      deleteCorrection: (id) => deleteDoc(doc(corrections, id)),
      watchGeminiCommands(updated, failed) {
        return onSnapshot(commandCollection, { includeMetadataChanges: true }, (snapshot) => {
          if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;
          const instructions = new Map(snapshot.docs.map((entry) => [entry.id, entry.data().instruction]));
          updated(commandSlots.map(({ id }) => {
            const instruction = instructions.get(id);
            return typeof instruction === "string" ? instruction : "";
          }));
        }, failed);
      },
      saveGeminiCommand(index, instruction) {
        const slot = commandSlots[index]!;
        return instruction ? setDoc(slot, { instruction }) : deleteDoc(slot);
      },
      importGeminiCommands(instructions) {
        return runTransaction(database, async (transaction) => {
          const current = await Promise.all(commandSlots.map((slot) => transaction.get(slot)));
          for (const [index, slot] of current.entries()) {
            const instruction = instructions[index];
            if (!slot.exists() && instruction) transaction.set(slot.ref, { instruction });
          }
        });
      },
    };
  };
}
