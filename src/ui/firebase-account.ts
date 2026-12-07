import { initializeApp, type FirebaseOptions } from "firebase/app";
import {
  connectAuthEmulator, getAuth, GoogleAuthProvider, onAuthStateChanged, reauthenticateWithPopup, signInWithPopup, signOut,
} from "firebase/auth";
import type { CloudPreferences, createPreferencesStore } from "./firebase-preferences";

export interface AccountSession extends CloudPreferences {
  name: string;
  authorizeDrive: () => Promise<string>;
}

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
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  let storage: Promise<ReturnType<typeof createPreferencesStore>> | undefined;

  onAuthStateChanged(auth, (user) => {
    if (!user) {
      onSession();
      return;
    }
    storage ??= import("./firebase-preferences").then(({ createPreferencesStore }) => createPreferencesStore(app, emulated));
    const preferences = storage.then((forUser) => forUser(user.uid));
    onSession({
      name: user.displayName || user.email || "Google 帳號",
      async authorizeDrive() {
        const drive = new GoogleAuthProvider();
        drive.addScope("https://www.googleapis.com/auth/drive.appdata");
        if (user.email) drive.setCustomParameters({ login_hint: user.email });
        const result = await reauthenticateWithPopup(user, drive);
        const token = GoogleAuthProvider.credentialFromResult(result)?.accessToken;
        if (!token || auth.currentUser !== user) throw new Error("Drive authorization did not match the signed-in account.");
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
      setCandidate: (reading, word) => preferences.then((store) => store.setCandidate(reading, word)),
    });
  });
  return {
    signIn: () => signInWithPopup(auth, provider),
    signOut: () => signOut(auth),
  };
}
