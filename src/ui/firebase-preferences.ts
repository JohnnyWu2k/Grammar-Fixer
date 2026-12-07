import type { FirebaseApp } from "firebase/app";
import {
  collection, connectFirestoreEmulator, doc, getFirestore, onSnapshot, setDoc, writeBatch,
  type SnapshotMetadata,
} from "firebase/firestore";
import type { AnalysisOptions } from "../core/types";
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
}

export function createPreferencesStore(app: FirebaseApp, emulated: boolean): (uid: string) => CloudPreferences {
  const database = getFirestore(app);
  if (emulated) connectFirestoreEmulator(database, "127.0.0.1", 8080);
  return (uid) => {
    const settingsDoc = doc(database, "users", uid);
    const candidatesCollection = collection(settingsDoc, "candidatePreferences");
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
    };
  };
}
