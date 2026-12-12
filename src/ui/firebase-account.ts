import { t } from "./locale";
import { initializeApp, type FirebaseOptions } from "firebase/app";
import {
  connectAuthEmulator, getAuth, GoogleAuthProvider, onAuthStateChanged, reauthenticateWithPopup, signInWithPopup, signOut,
} from "firebase/auth";
import type { CloudPreferences, createPreferencesStore } from "./firebase-preferences";

export interface AccountSession extends CloudPreferences {
  name: string;
  email?: string;
  authorizeDrive: () => Promise<string>;
}

const driveScope = "https://www.googleapis.com/auth/drive.appdata";
const driveConsentKey = "grammend:drive-authorized";

async function hostingConfig(): Promise<FirebaseOptions> {
  // Hosting serves this public configuration for the same project as the website.
  const response = await fetch("/__/firebase/init.json", { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error("Firebase Hosting configuration is unavailable.");
  const config: FirebaseOptions = await response.json();
  if (!config.projectId || !config.apiKey) {
    throw new Error("Firebase Hosting configuration is incomplete.");
  }
  return { ...config, authDomain: location.host };
}

export async function connectAccount(onSession: (session?: AccountSession) => void) {
  const emulated = import.meta.env.DEV && import.meta.env.VITE_USE_FIREBASE_EMULATORS === "true";
  const config = emulated
    ? { projectId: "demo-grammar-fixer", apiKey: "demo-api-key", authDomain: location.host }
    : await hostingConfig();
  const app = initializeApp(config);
  const auth = getAuth(app);
  if (emulated) {
    connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  }
  auth.languageCode = "zh-TW";
  let signInDrive: { uid: string; token: string } | undefined;
  let storage: Promise<ReturnType<typeof createPreferencesStore>> | undefined;

  onAuthStateChanged(auth, (user) => {
    if (!user) {
      signInDrive = undefined;
      onSession();
      return;
    }
    storage ??= import("./firebase-preferences").then(({ createPreferencesStore }) => createPreferencesStore(app, emulated));
    const preferences = storage.then((forUser) => forUser(user.uid));
    onSession({
      name: user.displayName || user.email || t("Google 帳號"),
      email: user.email ?? undefined,
      async authorizeDrive() {
        if (signInDrive?.uid === user.uid) {
          const { token } = signInDrive;
          signInDrive = undefined;
          return token;
        }
        const drive = new GoogleAuthProvider();
        drive.addScope(driveScope);
        if (user.email) drive.setCustomParameters({ login_hint: user.email });
        const result = await reauthenticateWithPopup(user, drive);
        const token = GoogleAuthProvider.credentialFromResult(result)?.accessToken;
        if (!token || auth.currentUser !== user) throw new Error("Drive authorization did not match the signed-in account.");
        // Remember the opt-in on this browser. The token and API key stay in memory.
        try { localStorage.setItem(driveConsentKey, "1"); } catch { /* Storage may be disabled. */ }
        return token;
      },
      watch(updated, failed) {
        let active = true;
        let stop: (() => void) | undefined;
        void preferences.then((store) => {
          if (active) stop = store.watch(updated, failed);
        }).catch(() => {
          if (active) failed();
        });
        return () => {
          active = false;
          stop?.();
        };
      },
      saveSettings: (settings) => preferences.then((store) => store.saveSettings(settings)),
      setCandidates: (changes) => preferences.then((store) => store.setCandidates(changes)),
      watchCorrections(updated, failed) {
        let active = true;
        let stop: (() => void) | undefined;
        void preferences.then((store) => {
          if (active) stop = store.watchCorrections(updated, failed);
        }).catch(() => {
          if (active) failed();
        });
        return () => {
          active = false;
          stop?.();
        };
      },
      setCorrectionMemory: (enabled) => preferences.then((store) => store.setCorrectionMemory(enabled)),
      saveCorrections: (records) => preferences.then((store) => store.saveCorrections(records)),
      deleteCorrection: (id) => preferences.then((store) => store.deleteCorrection(id)),
      watchGeminiCommands(updated, failed) {
        let active = true;
        let stop: (() => void) | undefined;
        void preferences.then((store) => {
          if (active) stop = store.watchGeminiCommands(updated, failed);
        }).catch(() => {
          if (active) failed();
        });
        return () => {
          active = false;
          stop?.();
        };
      },
      saveGeminiCommand: (index, instruction) => preferences.then((store) => store.saveGeminiCommand(index, instruction)),
      importGeminiCommands: (commands) => preferences.then((store) => store.importGeminiCommands(commands)),
    });
  });
  return {
    async signIn() {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
      let includeDrive = false;
      try { includeDrive = localStorage.getItem(driveConsentKey) === "1"; } catch { /* Storage may be disabled. */ }
      if (includeDrive) provider.addScope(driveScope);
      const result = await signInWithPopup(auth, provider);
      const token = includeDrive && GoogleAuthProvider.credentialFromResult(result)?.accessToken;
      if (token && auth.currentUser === result.user) signInDrive = { uid: result.user.uid, token };
    },
    signOut: () => signOut(auth),
  };
}
