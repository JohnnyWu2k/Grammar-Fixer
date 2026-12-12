import { t, onLocaleChange } from "./locale";
import type { AnalysisOptions } from "../core/types";
import type { AccountSession, connectAccount } from "./firebase-account";
import {
  EMPTY_PREFERENCES, PREFERENCES_KEY, isCandidateReading, isCandidateWord,
  readGuestPreferences, storeGuestPreferences, type Preferences,
} from "./preferences";

const SYNC_PAUSED = "grammend.preferences-sync-paused.v1";

export function mountPreferences(
  root: HTMLElement,
  accountButton: HTMLButtonElement,
  onChange: (preferences: Preferences, reset?: boolean) => void,
  notify: (message: string) => void,
  onAccount: (account?: AccountSession) => void,
) {
  const status = root.querySelector("#account-status")!;
  const sync = root.querySelector<HTMLInputElement>("#sync-preferences")!;
  const list = root.querySelector("#candidate-preference-list")!;
  const empty = root.querySelector<HTMLParagraphElement>("#candidate-preference-empty")!;
  const summary = root.querySelector("summary")!;
  let guest = readGuestPreferences();
  let displayedCandidates: Preferences["candidates"] | undefined;
  let account: Awaited<ReturnType<typeof connectAccount>> | undefined;
  let session: AccountSession | undefined;
  let stopWatching: (() => void) | undefined;
  let waitingForAuth = true;
  let changingAccount = false;
  let syncFailed = false;
  let syncStatus = "";
  let guestStatus = "訪客模式：偏好儲存在此瀏覽器。";
  let pendingWrites = 0;
  let preferenceScope = 0;
  let syncPaused = false;
  try { syncPaused = localStorage.getItem(SYNC_PAUSED) === "1"; } catch { /* Storage is optional. */ }

  function publish(value: Preferences, reset = false): void {
    onChange(value, reset);
    renderCandidates(value.candidates);
  }

  function renderCandidates(candidates: Preferences["candidates"], force = false): void {
    if (!force && candidates.size === displayedCandidates?.size
      && [...candidates].every(([reading, word]) => displayedCandidates?.get(reading) === word)) return;
    displayedCandidates = candidates;
    const focused = list.contains(document.activeElement);
    empty.hidden = candidates.size > 0;
    const items = [...candidates].sort(([a], [b]) => a.localeCompare(b, "zh-TW")).map(([reading, word]) => {
      const item = document.createElement("li");
      const label = document.createElement("span");
      label.textContent = `${word}（${reading}）`;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "quiet-button";
      remove.textContent = t("清除記錄");
      remove.setAttribute("aria-label", t("清除「{word}」（{reading}）的記錄", { word, reading }));
      remove.addEventListener("click", () => setCandidates(new Map([[reading, undefined]])));
      item.append(label, remove);
      return item;
    });
    list.replaceChildren(...items);
    if (focused) summary.focus({ preventScroll: true });
  }

  function renderAccount(): void {
    accountButton.disabled = !account || waitingForAuth || changingAccount;
    accountButton.textContent = session ? t("登出") : t("Google 登入");
    sync.disabled = !session;
    sync.checked = !!session && !syncPaused;
  }

  function renderSync(): void {
    if (!session) return;
    const message = syncPaused ? "已暫停此瀏覽器的偏好同步。"
      : syncFailed ? "無法讀取雲端偏好，請重新整理後再試。"
      : pendingWrites > 0 ? "等待同步…" : syncStatus;
    const label = `${session.name} · ${t(message)}`;
    if (status.textContent !== label) status.textContent = label;
  }

  function startSession(next?: AccountSession): void {
    const wasSignedIn = session !== undefined;
    session = next;
    onAccount(next);
    waitingForAuth = false;
    renderAccount();
    usePreferences(wasSignedIn);
  }

  function usePreferences(reset: boolean): void {
    const next = session;
    stopWatching?.();
    stopWatching = undefined;
    syncFailed = false;
    pendingWrites = 0;
    const scope = ++preferenceScope;
    if (!next || syncPaused) {
      if (next) renderSync();
      else setGuestStatus("訪客模式：偏好儲存在此瀏覽器。");
      publish(guest, reset);
      return;
    }
    syncStatus = "正在讀取偏好…";
    renderSync();
    publish(EMPTY_PREFERENCES, true);
    stopWatching = next.watch((value, sync) => {
      if (scope !== preferenceScope) return;
      syncStatus = sync.loading ? "正在讀取偏好…"
        : sync.fromCache ? "目前無法連線，同步確認中" : "偏好已同步";
      renderSync();
      publish(value);
    }, () => {
      if (scope !== preferenceScope) return;
      syncFailed = true;
      renderSync();
    });
  }

  function updateGuest(update: (current: Preferences) => Preferences): void {
    guest = update(guest);
    try {
      storeGuestPreferences(guest);
    } catch {
      notify(t("瀏覽器無法儲存設定，本次開啟期間仍可使用。"));
    }
    publish(guest);
  }

  function saveCloud(write: (current: AccountSession) => Promise<void>): void {
    const current = session;
    if (!current) return;
    if (syncFailed) {
      notify(t("雲端偏好目前無法儲存，請重新整理後再試。"));
      return;
    }
    const scope = preferenceScope;
    pendingWrites++;
    renderSync();
    void write(current).catch(() => {
      if (scope !== preferenceScope) return;
      notify(t("未能儲存雲端偏好，請再試一次。"));
    }).finally(() => {
      if (scope !== preferenceScope) return;
      pendingWrites--;
      renderSync();
    });
  }

  function setCandidates(changes: ReadonlyMap<string, string | undefined>): void {
    if (!changes.size) return;
    const valid = new Map([...changes].filter(([reading, word]) =>
      isCandidateReading(reading) && (word === undefined || isCandidateWord(word))));
    if (!valid.size) return;
    if (session && !syncPaused) saveCloud((current) => current.setCandidates(valid));
    else updateGuest((current) => {
      const candidates = new Map(current.candidates);
      for (const [reading, word] of valid) {
        if (word === undefined) candidates.delete(reading);
        else candidates.set(reading, word);
      }
      return { ...current, candidates };
    });
  }

  sync.addEventListener("change", () => {
    if (!session) return;
    syncPaused = !sync.checked;
    try {
      if (syncPaused) localStorage.setItem(SYNC_PAUSED, "1");
      else localStorage.removeItem(SYNC_PAUSED);
    } catch {
      notify(t("瀏覽器無法儲存設定，本次開啟期間仍可使用。"));
    }
    usePreferences(true);
  });

  accountButton.addEventListener("click", async () => {
    if (!account || waitingForAuth || changingAccount) return;
    changingAccount = true;
    renderAccount();
    try {
      if (session) await account.signOut();
      else await account.signIn();
    } catch (error) {
      const code = error instanceof Error && "code" in error ? error.code : undefined;
      if (code === "auth/popup-blocked") notify(t("瀏覽器封鎖了登入視窗，請允許彈出視窗後再試。"));
      else if (code !== "auth/popup-closed-by-user") notify(session ? t("登出失敗，請再試一次。") : t("Google 登入失敗，請再試一次。"));
    } finally {
      changingAccount = false;
      renderAccount();
    }
  });
  window.addEventListener("storage", (event) => {
    if (event.key === PREFERENCES_KEY || event.key === null) {
      guest = readGuestPreferences();
      if (!session || syncPaused) publish(guest);
    }
    if (event.key === SYNC_PAUSED || event.key === null) {
      const paused = event.newValue === "1";
      if (syncPaused === paused) return;
      syncPaused = paused;
      renderAccount();
      if (session) usePreferences(true);
    }
  });

  function setGuestStatus(message: string): void {
    guestStatus = message;
    status.textContent = t(message);
  }

  onLocaleChange(() => {
    renderAccount();
    if (session) renderSync();
    else status.textContent = t(guestStatus);
    if (displayedCandidates) renderCandidates(displayedCandidates, true);
  });
  renderAccount();
  publish(guest, true);
  if (import.meta.env.DEV && import.meta.env.VITE_USE_FIREBASE_EMULATORS !== "true") {
    setGuestStatus("本機訪客模式：偏好儲存在此瀏覽器。");
    accountButton.hidden = true;
  } else {
    setGuestStatus("正在檢查登入狀態…");
    void import("./firebase-account").then(({ connectAccount }) => connectAccount(startSession)).then((client) => {
      account = client;
      renderAccount();
    }).catch(() => {
      setGuestStatus("Google 登入暫時無法使用。訪客偏好仍會儲存在此瀏覽器。");
    });
  }

  return {
    saveSettings(settings: Partial<AnalysisOptions>) {
      if (session && !syncPaused) saveCloud((current) => current.saveSettings(settings));
      else updateGuest((current) => ({ ...current, settings: { ...current.settings, ...settings } }));
    },
    setCandidates,
  };
}
