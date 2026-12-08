import type { AccountSession } from "./firebase-account";

const STORAGE_KEY = "grammend:gemini-commands:v1";
const SLOT_COUNT = 3;

function readCommands(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    if (Array.isArray(saved)) {
      return Array.from({ length: SLOT_COUNT }, (_, index) =>
        typeof saved[index] === "string" ? saved[index].trim() : "");
    }
  } catch {
    // A browser without accessible storage can still use default repair.
  }
  return Array<string>(SLOT_COUNT).fill("");
}

export function mountGeminiCommands(
  trigger: HTMLButtonElement,
  onOpen: () => void,
  execute: (instruction: string) => void,
) {
  const panel = document.querySelector<HTMLElement>("#gemini-commands")!;
  const list = panel.querySelector<HTMLElement>("#gemini-command-list")!;
  const form = panel.querySelector<HTMLFormElement>("#gemini-command-form")!;
  const label = panel.querySelector<HTMLElement>("#gemini-command-label")!;
  const input = panel.querySelector<HTMLTextAreaElement>("#gemini-command-text")!;
  const remove = panel.querySelector<HTMLButtonElement>("#gemini-command-delete")!;
  const cancel = panel.querySelector<HTMLButtonElement>("#gemini-command-cancel")!;
  const save = form.querySelector<HTMLButtonElement>("button[type=submit]")!;
  const importButton = panel.querySelector<HTMLButtonElement>("#gemini-command-import")!;
  const storage = panel.querySelector<HTMLElement>("#gemini-command-storage")!;
  const status = panel.querySelector<HTMLElement>("#gemini-command-status")!;
  let commands = readCommands();
  let guestCommands = commands;
  let account: AccountSession | undefined;
  let stopWatching: (() => void) | undefined;
  let cloudReady = false;
  let saving = false;
  let cloudMessage = "";
  let editing = 0;
  let canRun = false;
  let suppressClick = false;
  let press: { id: number; x: number; y: number; timer: number } | undefined;

  const slots = commands.map((_, index) => {
    const row = document.createElement("div");
    row.className = "gemini-command-row";
    const action = document.createElement("button");
    action.type = "button";
    action.className = "gemini-command-action";
    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "quiet-button";
    edit.textContent = "編輯";
    edit.setAttribute("aria-label", `編輯指令 ${index + 1}`);
    action.addEventListener("click", () => {
      const instruction = commands[index];
      if (instruction) {
        close();
        trigger.focus({ preventScroll: true });
        execute(instruction);
      } else openForm(index);
    });
    edit.addEventListener("click", () => openForm(index));
    row.append(action, edit);
    list.append(row);
    return { action, edit };
  });

  function renderSlots() {
    const ready = !account || cloudReady;
    list.hidden = !ready || !form.hidden;
    importButton.hidden = list.hidden || !account
      || !guestCommands.some((instruction, index) =>
        instruction && instruction.length <= input.maxLength && !commands[index]);
    importButton.disabled = saving;
    for (const control of [input, save, remove, cancel]) control.disabled = saving;
    storage.textContent = account ? cloudMessage : "訪客指令儲存在此瀏覽器。";
    for (const [index, { action, edit }] of slots.entries()) {
      const instruction = commands[index] ?? "";
      action.textContent = instruction.split("\n", 1)[0] || `＋ 新增指令 ${index + 1}`;
      action.title = instruction;
      action.disabled = saving || (!!instruction && !canRun);
      edit.hidden = !instruction;
      edit.disabled = saving;
    }
  }

  function showList(focusIndex = 0) {
    form.hidden = true;
    input.value = status.textContent = "";
    input.setCustomValidity("");
    renderSlots();
    if (list.hidden || saving || panel.hidden) return;
    const slot = slots[focusIndex]!;
    (slot.action.disabled ? slot.edit : slot.action).focus({ preventScroll: true });
  }

  function openForm(index: number) {
    editing = index;
    input.value = commands[index] ?? "";
    label.textContent = `系統指令 ${index + 1}`;
    remove.hidden = !input.value;
    form.hidden = false;
    renderSlots();
    input.focus();
  }

  async function saveToAccount(
    session: AccountSession, write: () => Promise<void>, success: string, onSaved?: () => void,
  ) {
    if (!cloudReady || saving) return;
    saving = true;
    cloudMessage = "正在同步到帳號…";
    status.textContent = "";
    renderSlots();
    try {
      await write();
      if (account !== session) return;
      cloudMessage = success;
      saving = false;
      onSaved?.();
    } catch {
      if (account !== session) return;
      cloudMessage = "無法同步到帳號，請再試一次。";
    } finally {
      if (account === session) {
        saving = false;
        renderSlots();
      }
    }
  }

  function saveCommand(instruction: string) {
    const session = account;
    if (session) {
      const index = editing;
      void saveToAccount(session, () => session.saveGeminiCommand(index, instruction),
        instruction ? "已儲存到帳號。" : "已從帳號移除。", () => {
          if (!form.hidden) showList(index);
        });
      return;
    }
    const next = readCommands();
    next[editing] = instruction;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      status.textContent = "瀏覽器無法儲存指令，請確認儲存空間設定後再試。";
      return;
    }
    commands = guestCommands = next;
    showList(editing);
  }

  input.addEventListener("input", () => input.setCustomValidity(""));
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const instruction = input.value.trim();
    if (!instruction) {
      input.setCustomValidity("請輸入系統指令。");
      input.reportValidity();
      return;
    }
    if (instruction.length > input.maxLength) {
      input.setCustomValidity(`系統指令最多 ${input.maxLength} 個字元。`);
      input.reportValidity();
      return;
    }
    saveCommand(instruction);
  });
  remove.addEventListener("click", () => saveCommand(""));
  cancel.addEventListener("click", () => showList(editing));
  importButton.addEventListener("click", () => {
    const session = account;
    if (!session) return;
    const instructions = guestCommands.map((instruction) => instruction.length <= input.maxLength ? instruction : "");
    void saveToAccount(session, () => session.importGeminiCommands(instructions), "已同步帳號中的指令。");
  });

  function open() {
    if (!panel.hidden) return;
    onOpen();
    guestCommands = readCommands();
    if (!account) commands = guestCommands;
    panel.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    showList();
  }

  function close() {
    panel.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
  }

  function clearPress() {
    if (press) window.clearTimeout(press.timer);
    press = undefined;
  }

  trigger.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary) return;
    suppressClick = false;
    clearPress();
    if (event.pointerType !== "touch") return;
    press = {
      id: event.pointerId, x: event.clientX, y: event.clientY,
      timer: window.setTimeout(() => {
        suppressClick = true;
        open();
      }, 500),
    };
  });
  trigger.addEventListener("pointermove", (event) => {
    if (press?.id === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) {
      clearPress();
    }
  });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) {
    trigger.addEventListener(type, (event) => {
      if (press?.id === event.pointerId) clearPress();
    });
  }
  trigger.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    clearPress();
    suppressClick = true;
    open();
  });
  trigger.addEventListener("click", (event) => {
    if (!suppressClick || (event.detail === 0 && !(event instanceof PointerEvent && event.pointerType === "touch"))) return;
    suppressClick = false;
    event.stopImmediatePropagation();
  });
  trigger.addEventListener("keydown", (event) => {
    if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
    event.preventDefault();
    open();
  });
  for (const control of [trigger, panel]) {
    control.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || panel.hidden) return;
      event.preventDefault();
      close();
      trigger.focus({ preventScroll: true });
    });
  }
  document.addEventListener("pointerdown", (event) => {
    if (event.target instanceof Node && !panel.contains(event.target) && !trigger.contains(event.target)) close();
  });

  return {
    open,
    close,
    setAccount(session?: AccountSession) {
      stopWatching?.();
      stopWatching = undefined;
      account = session;
      saving = cloudReady = false;
      cloudMessage = "正在讀取帳號指令…";
      commands = session ? Array<string>(SLOT_COUNT).fill("") : readCommands();
      close();
      showList();
      if (!session) return;
      stopWatching = session.watchGeminiCommands((saved) => {
        if (account !== session) return;
        commands = saved;
        if (!cloudReady) cloudMessage = "指令會同步到 Google 帳號。";
        cloudReady = true;
        renderSlots();
      }, () => {
        if (account !== session) return;
        cloudReady = false;
        cloudMessage = "無法讀取帳號指令，請重新整理後再試。";
        showList();
      });
    },
    setCanRun(value: boolean) {
      if (canRun === value) return;
      canRun = value;
      if (!panel.hidden) renderSlots();
    },
  };
}
