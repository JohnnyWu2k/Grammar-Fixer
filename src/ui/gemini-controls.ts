import { GeminiUserError } from "./gemini-error";
import { DriveAuthorizationError, driveVault } from "./drive-vault";
import type { AccountSession } from "./firebase-account";
import { repairText } from "./gemini";

export function mountGemini(readDraft: () => string, apply: (text: string) => void) {
  function field<T extends HTMLElement>(name: string) {
    return document.querySelector<T>(`#gemini-${name}`)!;
  }
  const key = field<HTMLInputElement>("key");
  const model = field<HTMLSelectElement>("model");
  const run = field<HTMLButtonElement>("run");
  const settingsButton = field<HTMLButtonElement>("settings-toggle");
  const settings = field("settings");
  const save = field<HTMLButtonElement>("save");
  const load = field<HTMLButtonElement>("load");
  const remove = field<HTMLButtonElement>("delete");
  const result = field("result");
  const preview = field("preview");
  const status = field("status");
  const storageHint = field("storage-hint");
  let account: AccountSession | undefined;
  let sending: AbortController | undefined;
  let storing: AbortController | undefined;
  let driveToken: string | undefined;
  let original: string | undefined;

  function setSettingsOpen(open: boolean) {
    settings.hidden = !open;
    settingsButton.setAttribute("aria-expanded", String(open));
  }

  settingsButton.addEventListener("click", () => setSettingsOpen(settings.hasAttribute("hidden")));
  settings.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    setSettingsOpen(false);
    settingsButton.focus();
  });

  function render() {
    run.disabled = !!sending || !!storing || !readDraft().trim() || !key.value.trim();
    save.disabled = !account || !!storing || !key.value.trim();
    load.disabled = !account || !!storing;
    remove.disabled = !account || !!storing;
    key.disabled = !!storing;
    storageHint.hidden = !!account;
  }

  function discardResult() {
    sending?.abort();
    sending = undefined;
    original = undefined;
    preview.textContent = "";
    result.hidden = true;
  }

  function editorChanged() {
    if (original !== undefined && readDraft() !== original) {
      discardResult();
      status.textContent = "原文已變更，可重新傳送修復。";
    }
    render();
  }

  run.addEventListener("click", async () => {
    if (run.disabled) return;
    discardResult();
    const controller = new AbortController();
    sending = controller;
    original = readDraft();
    render();
    status.textContent = "Gemini 修復中…";
    try {
      const output = await repairText(original, model.value, key.value.trim(),
        AbortSignal.any([controller.signal, AbortSignal.timeout(90000)]));
      if (sending !== controller || readDraft() !== original) return;
      result.hidden = output === original;
      preview.textContent = output;
      status.textContent = result.hidden ? "Gemini 建議保留原文。" : "修復完成，請確認預覽。";
    } catch (error) {
      if (sending === controller) status.textContent = message(error, "修復失敗，請確認連線後再試。");
    } finally {
      if (sending === controller) sending = undefined;
      render();
    }
  });

  function message(error: unknown, fallback: string) {
    return error instanceof GeminiUserError ? error.message : fallback;
  }

  field("apply").addEventListener("click", () => {
    if (original !== readDraft() || result.hidden) return;
    const output = preview.textContent!;
    discardResult();
    apply(output);
    status.textContent = "已套用修復，可按「復原」還原原文。";
  });

  async function storage(action: "save" | "load" | "delete") {
    const session = account;
    if (!session || storing) return;
    if (action === "delete" && !window.confirm("從 Google Drive 刪除此帳號的 Gemini 金鑰備份？")) return;
    const operation = new AbortController();
    storing = operation;
    discardResult();
    render();
    status.textContent = "正在連接 Google Drive…";
    try {
      const token = driveToken ?? await session.authorizeDrive();
      operation.signal.throwIfAborted();
      driveToken = token;
      const vault = driveVault(token, AbortSignal.any([operation.signal, AbortSignal.timeout(30000)]));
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
      if (error instanceof DriveAuthorizationError) driveToken = undefined;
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
    discardResult();
    status.textContent = "";
    render();
  });
  function clearSecrets() {
    storing?.abort();
    storing = undefined;
    driveToken = undefined;
    discardResult();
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
      clearSecrets();
    },
  };
}
