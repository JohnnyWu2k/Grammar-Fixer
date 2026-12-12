import { t, onLocaleChange } from "./locale";
import type { Correction, SavedCorrection } from "../core/correction-memory";
import type { AccountSession } from "./firebase-account";

export function mountCorrectionMemory(root: HTMLElement, changed: () => void, notify: (message: string) => void) {
  const toggle = root.querySelector<HTMLInputElement>("#remember-corrections")!;
  const share = root.querySelector<HTMLInputElement>("#share-gemini-preferences")!;
  const status = root.querySelector("#correction-memory-status")!;
  const list = root.querySelector("#correction-memory-list")!;
  let session: AccountSession | undefined;
  let stop: (() => void) | undefined;
  let enabled = false;
  let ready = false;
  let saving = false;
  let failed = false;
  let records: readonly SavedCorrection[] = [];

  function render() {
    toggle.disabled = !ready || saving || failed;
    toggle.checked = enabled;
    share.disabled = !active();
    if (!enabled) share.checked = false;
    status.textContent = !session ? t("登入 Google 後即可啟用。")
      : failed ? t("目前無法讀取修正記錄。")
        : !ready ? t("正在讀取修正記錄…")
          : records.length ? t("最近 {count} 筆修正", { count: records.length }) : t("目前沒有修正記錄。");
    list.replaceChildren(...records.map(record => {
      const row = document.createElement("li");
      const text = document.createElement("span");
      text.textContent = `${record.left}「${record.before}」${record.right} ${record.source === "reverted" ? t("曾改回，取消採用") : "→"} ${record.after}`;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "quiet-button";
      remove.textContent = t("清除記錄");
      remove.addEventListener("click", () => {
        remove.disabled = true;
        void session?.deleteCorrection(record.id).catch(() => {
          remove.disabled = false;
          notify(t("無法清除修正記錄，請再試一次。"));
        });
      });
      row.append(text, remove);
      return row;
    }));
  }

  toggle.addEventListener("change", async () => {
    const current = session;
    if (!current || !ready || saving || failed) return;
    const previous = enabled;
    enabled = toggle.checked;
    saving = true;
    render();
    changed();
    try {
      await current.setCorrectionMemory(enabled);
    } catch {
      if (session !== current) return;
      enabled = previous;
      notify(t("無法變更修正記憶設定，請再試一次。"));
    } finally {
      if (session === current) {
        saving = false;
        render();
        changed();
      }
    }
  });

  function active() { return ready && enabled && !saving && !failed; }

  onLocaleChange(render);
  render();
  return {
    active,
    shareWithGemini: () => active() && share.checked,
    records: () => active() ? records : [],
    save(corrections: readonly Correction[]) {
      if (!active() || !corrections.length) return;
      const current = session;
      void current?.saveCorrections(corrections).catch(() => {
        if (session === current) notify(t("未能儲存這次修正記錄。"));
      });
    },
    setAccount(next?: AccountSession) {
      if (session === next) return;
      stop?.();
      stop = undefined;
      session = next;
      enabled = ready = saving = failed = false;
      records = [];
      render();
      changed();
      stop = next?.watchCorrections((optedIn, recent) => {
        if (session !== next) return;
        ready = true;
        enabled = optedIn;
        records = recent;
        render();
        changed();
      }, () => {
        if (session !== next) return;
        failed = true;
        render();
        changed();
      });
    },
  };
}
