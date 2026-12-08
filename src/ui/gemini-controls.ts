import type { geminiPreferences } from "../core/correction-memory";
import type { Suggestion } from "../core/types";
import { GeminiUserError } from "./gemini-error";
import { DriveKeyMissing, driveVault } from "./drive-vault";
import type { AccountSession } from "./firebase-account";
import { repairText } from "./gemini";
import { mountGeminiCommands } from "./gemini-commands";

interface GeminiEditor {
  readDraft: () => string;
  prepareDraft: (text: string) => Promise<{ text: string; rules: Suggestion[]; preferences: ReturnType<typeof geminiPreferences> }>;
  showSuggestions: (original: string, corrected: string, rules: Suggestion[]) => number;
}

export function mountGemini({ readDraft, prepareDraft, showSuggestions }: GeminiEditor) {
  function field<T extends HTMLElement>(name: string) {
    return document.querySelector<T>(`#gemini-${name}`)!;
  }
  const key = field<HTMLInputElement>("key");
  const keyLink = field<HTMLAnchorElement>("key-link");
  const keyPage = keyLink.href;
  const model = field<HTMLSelectElement>("model");
  const run = field<HTMLButtonElement>("run");
  const buttonGroup = field("button-group");
  const settingsButton = field<HTMLButtonElement>("settings-toggle");
  const settings = field("settings");
  const save = field<HTMLButtonElement>("save");
  const load = field<HTMLButtonElement>("load");
  const remove = field<HTMLButtonElement>("delete");
  const status = field("status");
  const storageHint = field("storage-hint");
  let account: AccountSession | undefined;
  let sending: AbortController | undefined;
  let storing: AbortController | undefined;
  let driveToken: string | undefined;
  let original: string | undefined;
  let reviewedDraft: string | undefined;

  function setSettingsOpen(open: boolean) {
    if (open) commands.close();
    settings.hidden = !open;
    settingsButton.setAttribute("aria-expanded", String(open));
  }

  const commands = mountGeminiCommands(run, () => setSettingsOpen(false), (instruction) => void submit(instruction));
  field("open-commands").addEventListener("click", commands.open);
  settingsButton.addEventListener("click", () => setSettingsOpen(settings.hasAttribute("hidden")));
  function closeWithEscape(event: KeyboardEvent) {
    if (event.key !== "Escape") return;
    setSettingsOpen(false);
    settingsButton.focus();
  }
  settings.addEventListener("keydown", closeWithEscape);
  settingsButton.addEventListener("keydown", closeWithEscape);
  document.addEventListener("pointerdown", (event) => {
    if (settings.hasAttribute("hidden") || !(event.target instanceof Node)) return;
    if (!settings.contains(event.target) && !buttonGroup.contains(event.target)) setSettingsOpen(false);
  });

  function render() {
    const busy = !!sending || !!storing;
    const canRun = !busy && !!readDraft().trim();
    run.setAttribute("aria-disabled", String(!canRun));
    commands.setCanRun(canRun);
    save.disabled = !account || busy || !key.value.trim();
    load.disabled = !account || busy;
    remove.disabled = !account || busy;
    key.disabled = !!storing;
    storageHint.hidden = !!account;
  }

  function cancelRequest() {
    sending?.abort();
    sending = undefined;
    original = undefined;
  }

  function editorChanged() {
    if (original !== undefined && readDraft() !== original) {
      cancelRequest();
      status.textContent = "原文已變更，可重新傳送修復。";
    }
    if (reviewedDraft !== undefined && readDraft() !== reviewedDraft) {
      reviewedDraft = undefined;
      if (!sending) status.textContent = "";
    }
    render();
  }

  async function submit(instruction?: string) {
    if (run.getAttribute("aria-disabled") === "true") return;
    commands.close();
    const session = account;
    const draft = readDraft();
    let secret = key.value.trim();
    if (!secret && !session) {
      setSettingsOpen(true);
      key.focus();
      status.textContent = "請輸入 Gemini API 金鑰，或登入 Google 取回備份。";
      return;
    }
    const controller = new AbortController();
    setSettingsOpen(false);
    sending = controller;
    original = draft;
    reviewedDraft = undefined;
    const selectedModel = model.value;
    render();
    try {
      if (!secret && session) {
        status.textContent = "正在從 Google Drive 取回金鑰…";
        const vault = await connectDrive(session, controller.signal);
        secret = (await vault.read()).trim();
        controller.signal.throwIfAborted();
        key.value = secret;
      }
      status.textContent = "正在檢查注音鍵碼…";
      const prepared = await prepareDraft(draft);
      controller.signal.throwIfAborted();
      status.textContent = instruction ? "Gemini 正在執行自訂指令…" : "Gemini 修復中…";
      const output = await repairText(prepared.text, selectedModel, secret,
        AbortSignal.any([controller.signal, AbortSignal.timeout(90000)]), prepared.preferences, instruction);
      if (sending !== controller || readDraft() !== draft) return;
      const count = showSuggestions(draft, output, prepared.rules);
      reviewedDraft = draft;
      status.textContent = count ? `Gemini 提出 ${count} 項建議，請點選文字下方的色框確認。`
        : "Gemini 建議保留原文。";
    } catch (error) {
      if (sending !== controller) return;
      if (error instanceof DriveKeyMissing) {
        setSettingsOpen(true);
        key.focus();
      }
      status.textContent = message(error, "修復失敗，請確認連線或 Google 授權後再試。");
    } finally {
      if (sending === controller) {
        sending = undefined;
        original = undefined;
      }
      render();
    }
  }

  run.addEventListener("click", () => void submit());

  function message(error: unknown, fallback: string) {
    return error instanceof GeminiUserError ? error.message : fallback;
  }

  async function connectDrive(session: AccountSession, signal: AbortSignal) {
    const token = driveToken ?? await session.authorizeDrive();
    signal.throwIfAborted();
    driveToken = token;
    return driveVault(token, AbortSignal.any([signal, AbortSignal.timeout(30000)]), () => {
      if (driveToken === token) driveToken = undefined;
    });
  }

  async function storage(action: "save" | "load" | "delete") {
    const session = account;
    if (!session || storing || sending) return;
    if (action === "delete" && !window.confirm("從 Google Drive 刪除此帳號的 Gemini 金鑰備份？")) return;
    const operation = new AbortController();
    storing = operation;
    render();
    status.textContent = "正在連接 Google Drive…";
    try {
      const vault = await connectDrive(session, operation.signal);
      if (action === "save") {
        await vault.save(key.value.trim());
      } else if (action === "load") {
        const secret = await vault.read();
        if (storing === operation) key.value = secret;
      } else {
        await vault.remove();
        if (storing === operation) key.value = "";
      }
      if (storing !== operation) return;
      status.textContent = action === "save" ? "金鑰已儲存到 Google Drive。"
        : action === "load" ? "已取回金鑰，可開始修復。" : "已刪除金鑰備份。";
    } catch (error) {
      if (storing !== operation) return;
      status.textContent = message(error, "無法存取金鑰備份，請確認 Google Drive 授權與網路連線。");
    } finally {
      if (storing === operation) storing = undefined;
      render();
    }
  }

  save.addEventListener("click", () => void storage("save"));
  load.addEventListener("click", () => void storage("load"));
  remove.addEventListener("click", () => void storage("delete"));
  for (const control of [key, model]) control.addEventListener("input", () => {
    cancelRequest();
    status.textContent = "";
    render();
  });
  function clearSecrets() {
    storing?.abort();
    storing = undefined;
    driveToken = undefined;
    reviewedDraft = undefined;
    cancelRequest();
    key.value = status.textContent = "";
    render();
  }
  window.addEventListener("pagehide", clearSecrets);
  render();
  return {
    editorChanged,
    setAccount(session?: AccountSession) {
      if (account === session) return;
      account = session;
      commands.setAccount(session);
      clearSecrets();
      keyLink.href = keyPage;
      if (session?.email) {
        const destination = new URL(keyPage);
        destination.searchParams.set("authuser", session.email);
        const chooser = new URL("https://accounts.google.com/AccountChooser");
        chooser.searchParams.set("Email", session.email);
        chooser.searchParams.set("continue", destination.href);
        keyLink.href = chooser.href;
      }
    },
  };
}
