import { t } from "./locale";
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

export function mountGemini(panel: HTMLDialogElement, { readDraft, prepareDraft, showSuggestions }: GeminiEditor) {
  function field<T extends HTMLElement>(name: string) {
    return document.querySelector<T>(`#gemini-${name}`)!;
  }
  const key = field<HTMLInputElement>("key");
  const keyLink = field<HTMLAnchorElement>("key-link");
  const keyPage = keyLink.href;
  const model = field<HTMLSelectElement>("model");
  const run = field<HTMLButtonElement>("run");
  const options = panel.querySelector<HTMLElement>("#settings-options")!;
  const settings = field<HTMLDetailsElement>("settings");
  const openCommands = field<HTMLButtonElement>("open-commands");
  const save = field<HTMLButtonElement>("save");
  const load = field<HTMLButtonElement>("load");
  const remove = field<HTMLButtonElement>("delete");
  const status = field("status");
  const settingsStatus = field("settings-status");
  const storageHint = field("storage-hint");
  let account: AccountSession | undefined;
  let sending: AbortController | undefined;
  let storing: AbortController | undefined;
  let driveToken: string | undefined;
  let original: string | undefined;
  let reviewedDraft: string | undefined;

  const commands = mountGeminiCommands(run, (open) => {
    options.hidden = open;
    if (open) {
      if (!panel.open) panel.showModal();
      panel.scrollTop = 0;
    }
  }, (instruction) => void submit(instruction));
  openCommands.addEventListener("click", commands.open);
  field("back-settings").addEventListener("click", () => {
    commands.close();
    settings.open = true;
    openCommands.focus();
  });
  panel.addEventListener("close", () => {
    if (!panel.open) commands.close();
  });

  function showKeySettings(message: string) {
    commands.close();
    settings.open = true;
    if (!panel.open) panel.showModal();
    settingsStatus.textContent = message;
    key.focus();
  }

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
      status.textContent = t("原文已變更，可重新傳送修復。");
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
      showKeySettings(t("請輸入 Gemini API 金鑰，或登入 Google 取回備份。"));
      return;
    }
    const controller = new AbortController();
    panel.close();
    sending = controller;
    original = draft;
    reviewedDraft = undefined;
    const selectedModel = model.value;
    render();
    try {
      if (!secret && session) {
        status.textContent = t("正在從 Google Drive 取回金鑰…");
        const vault = await connectDrive(session, controller.signal);
        secret = (await vault.read()).trim();
        controller.signal.throwIfAborted();
        key.value = secret;
      }
      status.textContent = t("正在檢查注音鍵碼…");
      const prepared = await prepareDraft(draft);
      controller.signal.throwIfAborted();
      status.textContent = instruction ? t("Gemini 正在執行自訂指令…") : t("Gemini 修復中…");
      const output = await repairText(prepared.text, selectedModel, secret,
        AbortSignal.any([controller.signal, AbortSignal.timeout(90000)]), prepared.preferences, instruction);
      if (sending !== controller || readDraft() !== draft) return;
      const count = showSuggestions(draft, output, prepared.rules);
      reviewedDraft = draft;
      status.textContent = count ? t("Gemini 提出 {count} 項建議，請點選文字下方的色框確認。", { count })
        : t("Gemini 建議保留原文。");
    } catch (error) {
      if (sending !== controller) return;
      const failure = message(error, t("修復失敗，請確認連線或 Google 授權後再試。"));
      if (error instanceof DriveKeyMissing) showKeySettings(failure);
      status.textContent = failure;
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
    return error instanceof GeminiUserError ? t(error.message) : fallback;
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
    if (action === "delete" && !window.confirm(t("從 Google Drive 刪除此帳號的 Gemini 金鑰備份？"))) return;
    const operation = new AbortController();
    storing = operation;
    render();
    settingsStatus.textContent = t("正在連接 Google Drive…");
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
      settingsStatus.textContent = action === "save" ? t("金鑰已儲存到 Google Drive。")
        : action === "load" ? t("已取回金鑰，可開始修復。") : t("已刪除金鑰備份。");
    } catch (error) {
      if (storing !== operation) return;
      settingsStatus.textContent = message(error, t("無法存取金鑰備份，請確認 Google Drive 授權與網路連線。"));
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
    status.textContent = settingsStatus.textContent = "";
    render();
  });
  function clearSecrets() {
    storing?.abort();
    storing = undefined;
    driveToken = undefined;
    reviewedDraft = undefined;
    cancelRequest();
    key.value = status.textContent = settingsStatus.textContent = "";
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
