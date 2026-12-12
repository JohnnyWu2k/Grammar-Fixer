import { t, onLocaleChange, suggestionMessage } from "./locale";
import { geminiPreferences, makeCorrection, manualFeedback, type Correction, withCorrectionMemory } from "../core/correction-memory";
import { geminiSuggestions, restoreZhuyinKeys } from "../core/gemini-edits";
import { protectedRanges } from "../core/protected";
import { MAX_SUGGESTIONS, MAX_TEXT_LENGTH, type AnalysisOptions, type Category, type Suggestion } from "../core/types";
import { RichEditor, mountFormatting } from "./rich-editor";
import { AnalyzerClient } from "./analyzer-client";
import { mountCorrectionMemory } from "./correction-memory-controls";
import { createExampleGenerator, type ExampleChoice } from "./examples";
import { confidenceLabel, EditorHighlights, visibleReplacement } from "./highlights";
import { mountGemini } from "./gemini-controls";
import { mountPreferences } from "./preference-controls";
import { EMPTY_PREFERENCES, candidateReading, rankCandidates, type Preferences } from "./preferences";
import { EditorState, type EditorSelection } from "./state";

const LABELS: Record<Category, string> = {
  spelling: "英文拼字", grammar: "英文文法", chinese: "中文用字",
  zhuyin: "輸入法還原", spacing: "文字間距", gemini: "Gemini", memory: "個人記憶",
};

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K, className = "", text = "",
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function required<T extends HTMLElement>(selector: string): T {
  const node = document.querySelector<T>(selector);
  if (!node) throw new Error(`Missing interface element: ${selector}`);
  return node;
}

function visibleText(text: string): string {
  return text === "" ? t("缺少空格") : text === " " ? t("空格") : text;
}

export function mountApp(): void {
  const source = required<RichEditor>("#source");
  const fit = (text: string) => text.length > MAX_TEXT_LENGTH
    ? text.slice(0, MAX_TEXT_LENGTH).replace(/[\uD800-\uDBFF]$/, "") : text;
  const formattedHistory = new Map<number, string>();
  mountFormatting(source, () => {
    state.format(readSelection());
    typing = undefined;
    renderEditorControls();
    renderSuggestions();
  });
  const state = new EditorState(fit(source.value));
  const analyzer = new AnalyzerClient();
  const nextExample = createExampleGenerator();
  const formatCount = new Intl.NumberFormat("en-US");
  const characterLimit = formatCount.format(MAX_TEXT_LENGTH);
  const highlights = new EditorHighlights(
    source, required("#editor-highlights"), required("#editor-highlights > div"),
    required("#inline-fixes"), required("#inline-candidates"),
    applySuggestion,
  );
  const details = required<HTMLDetailsElement>("#suggestion-details");
  const grid = required("#suggestions");
  const status = required("#analysis-status");
  const count = required("#suggestion-count");
  const charCount = required("#character-count");
  const clear = required<HTMLButtonElement>("#clear");
  const copy = required<HTMLButtonElement>("#copy");
  const undo = required<HTMLButtonElement>("#undo");
  const recheck = required<HTMLButtonElement>("#recheck");
  const applyAll = required<HTMLButtonElement>("#apply-preferred");
  const notification = required("#notification");
  const options: AnalysisOptions = { mode: "auto", spacing: false };
  let saved = EMPTY_PREFERENCES;
  const selections = new Map<string, string>();
  let suggestions: Suggestion[] = [];
  let localAnalysisPaused = false;
  let limited = false;
  let pending = false;
  let revision = 0;
  let composing = false;
  let compositionSelection: EditorSelection | undefined;
  let selectionBeforeInput: EditorSelection | undefined;
  let typing: { kind: string; time: number; after: EditorSelection } | undefined;
  let sample: { prefix: string; text: string } | undefined;
  let analysisTimer: ReturnType<typeof setTimeout> | undefined;
  let notificationTimer: ReturnType<typeof setTimeout> | undefined;
  const accepted = new Map<number, { previous: number; records: Correction[] }>();
  let manualBefore: string | undefined;
  let manualTimer: ReturnType<typeof setTimeout> | undefined;

  function notify(message: string): void {
    clearTimeout(notificationTimer);
    notification.textContent = message;
    notification.hidden = false;
    notificationTimer = setTimeout(() => { notification.hidden = true; }, 3500);
  }

  function readSelection(): EditorSelection {
    return { start: source.selectionStart, end: source.selectionEnd, direction: source.selectionDirection };
  }

  function updateEditor(selection?: EditorSelection, { focus = true, reveal = true } = {}): void {
    const { scrollTop, scrollLeft } = source;
    if (source.value !== state.text) source.value = state.text;
    if (selection) {
      if (focus) source.focus({ preventScroll: true });
      source.setSelectionRange(selection.start, selection.end, selection.direction);
    }
    source.scrollTop = scrollTop;
    source.scrollLeft = scrollLeft;
    if (selection && reveal) {
      const { top, bottom } = source.getBoundingClientRect();
      if (bottom <= 0 || top >= window.innerHeight) source.scrollIntoView({ block: "nearest" });
    }
  }

  function renderEditorControls(): void {
    if (!composing && source.value === state.text) {
      formattedHistory.set(state.version, source.innerHTML);
      if (formattedHistory.size > 101) formattedHistory.delete(formattedHistory.keys().next().value!);
    }
    const length = source.value.length;
    gemini.editorChanged();
    charCount.textContent = `${formatCount.format(length)} / ${characterLimit}`;
    copy.disabled = !length || composing;
    clear.disabled = !length || composing;
    undo.disabled = !state.canUndo || composing;
    recheck.disabled = !length || composing || localAnalysisPaused;
  }

  function rememberCandidates(applied: readonly { suggestion: Suggestion; replacement: string }[]): void {
    const choices = new Map<string, string>();
    for (const { suggestion, replacement } of applied) {
      if (suggestion.replacements.length < 2) continue;
      const reading = candidateReading(suggestion, replacement);
      if (reading !== undefined) choices.set(reading, replacement);
    }
    preferences.setCandidates(choices);
  }

  function flushManualCorrection(): void {
    clearTimeout(manualTimer);
    const before = manualBefore;
    manualBefore = undefined;
    if (before === undefined || !correctionMemory.active()) return;
    const record = manualFeedback(before, state.text, correctionMemory.records());
    if (record) correctionMemory.save([record]);
  }

  function rememberCorrections(previous: number, text: string, applied: readonly { suggestion: Suggestion; replacement: string }[]): void {
    if (!correctionMemory.active()) return;
    const protectedText = protectedRanges(text);
    const records = applied.flatMap(({ suggestion, replacement }) => {
      const source = suggestion.category === "gemini" ? "gemini" : "rule";
      const spelling = suggestion.category === "spelling" && suggestion.confidence === "high";
      const record = makeCorrection(text, { ...suggestion, replacement }, source, spelling, protectedText);
      return record ? [record] : [];
    });
    const contextual = applied.flatMap(({ suggestion, replacement }) => {
      const record = makeCorrection(text, { ...suggestion, replacement }, suggestion.category === "gemini" ? "gemini" : "rule", false, protectedText);
      return record ? [record] : [];
    });
    accepted.set(state.version, { previous, records: contextual });
    if (accepted.size > 50) accepted.delete(accepted.keys().next().value!);
    correctionMemory.save(records);
  }

  function applySuggestion(suggestion: Suggestion, replacement = selections.get(suggestion.id) ?? suggestion.replacements[0]): void {
    const { id, start, end, original, category } = suggestion;
    if (pending || composing || replacement === undefined) return;
    try {
      flushManualCorrection();
      const previous = state.version;
      const before = state.text;
      const selection = state.apply([{ start, end, original, replacement }], readSelection());
      if (!selection) return;
      typing = undefined;
      updateEditor(selection);
      rememberCandidates([{ suggestion, replacement }]);
      rememberCorrections(previous, before, [{ suggestion, replacement }]);
      notify(t("已套用 1 項修正。"));
      if (category === "gemini") {
        const shift = replacement.length - (end - start);
        suggestions = suggestions.filter(item => item.id !== id).map(item =>
          item.start < end ? item : { ...item, start: item.start + shift, end: item.end + shift });
        if (suggestions.length) {
          renderEditorControls();
          renderSuggestions();
          return;
        }
      }
      refresh(0);
    } catch (error) {
      notify(error instanceof RangeError ? t("修正後會超過字元上限。") : t("文字已更新，正在重新檢查。"));
      refresh(0);
    }
  }

  function suggestionCard(suggestion: Suggestion): HTMLElement {
    const card = element("article", "suggestion-card");
    card.dataset.category = suggestion.category;
    card.dataset.confidence = suggestion.confidence;
    const top = element("div", "suggestion-top");
    top.append(element("span", "category-label", t(LABELS[suggestion.category])));
    top.append(element("span", "confidence-label", confidenceLabel(suggestion.confidence)));
    const original = element("button", "suggestion-original", visibleText(suggestion.original));
    original.type = "button";
    original.setAttribute("aria-label", t("定位「{text}」", { text: visibleText(suggestion.original) }));
    original.addEventListener("click", () => highlights.reveal(suggestion));
    const needsChoice = suggestion.reviewOnly && suggestion.replacements.length > 1;
    let replacement = selections.get(suggestion.id) ?? (needsChoice ? undefined : suggestion.replacements[0]);
    const proposed = element("span", "suggestion-replacement", replacement === undefined ? t("請選擇候選") : suggestion.category === "gemini"
      ? visibleReplacement(replacement) : visibleText(replacement));
    const edit = element("div", "suggestion-edit");
    edit.append(original, proposed);
    const contextStart = Math.max(0, suggestion.start - 16);
    const contextEnd = Math.min(state.text.length, suggestion.end + 16);
    const context = `${contextStart > 0 ? "…" : ""}${state.text.slice(contextStart, contextEnd)}${contextEnd < state.text.length ? "…" : ""}`;
    card.append(top, edit, element("p", "suggestion-context", context),
      element("p", "suggestion-message", suggestionMessage(suggestion.message)));
    if (suggestion.replacements.length > 1) {
      const candidates = element("div", "candidate-options");
      candidates.setAttribute("role", "group");
      candidates.setAttribute("aria-label", t("{text} 的候選字", { text: suggestion.original }));
      for (const candidate of suggestion.replacements) {
        const button = element("button", "", candidate);
        button.type = "button";
        button.setAttribute("aria-pressed", String(candidate === replacement));
        button.addEventListener("click", () => {
          replacement = candidate;
          selections.set(suggestion.id, candidate);
          accept.disabled = false;
          for (const item of candidates.querySelectorAll("button")) {
            item.setAttribute("aria-pressed", String(item === button));
          }
          proposed.textContent = visibleText(candidate);
        });
        candidates.append(button);
      }
      card.append(candidates);
    }
    const actions = element("div", "suggestion-actions");
    const ignore = element("button", "quiet-button", t("忽略"));
    ignore.type = "button";
    ignore.addEventListener("click", () => {
      state.ignore(suggestion);
      renderSuggestions();
      (grid.querySelector<HTMLButtonElement>("button") ?? recheck).focus({ preventScroll: true });
    });
    const accept = element("button", "suggestion-apply", t("套用"));
    accept.type = "button";
    accept.disabled = replacement === undefined;
    accept.setAttribute("aria-label", suggestion.original ? t("套用「{text}」的修正", { text: suggestion.original })
      : t("套用「{text}」的建議", { text: visibleReplacement(replacement ?? "") }));
    accept.addEventListener("click", () => applySuggestion(suggestion));
    actions.append(ignore, accept);
    card.append(actions);
    return card;
  }

  function visibleSuggestions(): Suggestion[] {
    const available = withCorrectionMemory(state.text, suggestions, correctionMemory.records(), !localAnalysisPaused);
    return state.visible(available).map((suggestion) => rankCandidates(suggestion, saved.candidates));
  }

  function renderSuggestions(): void {
    const busy = pending || composing;
    const available = busy ? [] : visibleSuggestions();
    applyAll.disabled = busy || !available.some(s => !s.reviewOnly);
    grid.setAttribute("aria-busy", String(busy));
    grid.inert = busy;
    if (busy) {
      highlights.render(state.text, []);
      status.textContent = composing ? t("輸入法組字中") : t("檢查中…");
      return;
    }
    const visible = available.slice(0, MAX_SUGGESTIONS);
    count.textContent = String(visible.length);
    highlights.render(state.text, visible);
    details.hidden = !visible.length;
    renderDetails(visible);
    status.textContent = !state.text.trim() ? t("等待輸入")
      : limited || available.length > MAX_SUGGESTIONS ? t("建議過多，顯示前 80 項")
        : visible.length ? t("點文字下方的建議即可替換")
          : localAnalysisPaused ? t("本機校正已暫停，編輯文字後會恢復。") : t("目前沒有建議");
  }

  function renderDetails(visible: Suggestion[]): void {
    grid.replaceChildren(...(details.open ? visible.map(suggestionCard) : []));
  }

  details.addEventListener("toggle", () => {
    if (!pending && !composing) renderDetails(visibleSuggestions().slice(0, MAX_SUGGESTIONS));
  });

  function refresh(delay = 240): void {
    clearTimeout(analysisTimer);
    const current = ++revision;
    suggestions = [];
    selections.clear();
    limited = false;
    pending = Boolean(state.text.trim()) && !composing && !localAnalysisPaused;
    renderEditorControls();
    renderSuggestions();
    if (!pending) return;
    analysisTimer = setTimeout(() => {
      void analyzer.analyze(state.text, { ...options }).then((result) => {
        if (current !== revision) return;
        suggestions = result.suggestions;
        limited = result.limited;
        pending = false;
        renderSuggestions();
      }).catch(() => {
        if (current !== revision) return;
        pending = false;
        renderSuggestions();
        status.textContent = t("無法完成檢查，可使用「重新檢查」再試一次。");
      });
    }, delay);
  }

  function inputChanged(kind = "", before = selectionBeforeInput): void {
    selectionBeforeInput = undefined;
    const value = fit(source.value);
    if (value !== source.value) {
      source.value = value;
      notify(t("已保留字元上限以內的內容。"));
    }
    const time = performance.now();
    const joinsTyping = /^(insertText|deleteContentBackward|deleteContentForward)$/.test(kind);
    const merge = Boolean(joinsTyping && before && typing && typing.kind === kind && time - typing.time < 800
      && before.start === before.end && before.start === typing.after.start && before.end === typing.after.end);
    const previousText = state.text;
    if (!state.edit(value, before, merge)) return;
    if (correctionMemory.active()) {
      manualBefore ??= previousText;
      clearTimeout(manualTimer);
      manualTimer = setTimeout(flushManualCorrection, 700);
    }
    localAnalysisPaused = false;
    typing = joinsTyping ? { kind, time, after: readSelection() } : undefined;
    refresh();
  }

  function loadExample(choice: ExampleChoice): void {
    if (composing) return;
    const example = nextExample(choice);
    const previousSample = sample && state.text === sample.prefix + sample.text ? sample : undefined;
    const prefix = previousSample?.prefix
      ?? (state.text ? state.text + (state.text.endsWith("\n") ? "\n" : "\n\n") : "");
    const text = prefix + example.text;
    if (text.length > MAX_TEXT_LENGTH) {
      notify(t("空間不足，未加入範例。"));
      return;
    }
    typing = undefined;
    flushManualCorrection();
    if (!state.edit(text, readSelection())) return;
    localAnalysisPaused = false;
    sample = { prefix, text: example.text };
    const end = text.length;
    updateEditor({ start: end, end }, { reveal: choice !== "random" });
    source.scrollTop = source.scrollHeight;
    refresh(0);
    if (prefix && !previousSample) notify(t("範例已附加在文末。"));
    if (choice === "random") {
      document.querySelector("#workspace")?.scrollIntoView({
        block: "start",
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      });
    }
  }

  function restore(direction: "undo" | "redo"): void {
    if (composing) return;
    const previous = state.version;
    const selection = state[direction](readSelection());
    if (!selection) return;
    const html = formattedHistory.get(state.version);
    if (html !== undefined) source.innerHTML = html;
    const action = accepted.get(direction === "undo" ? previous : state.version);
    if (action?.previous === (direction === "undo" ? state.version : previous)) {
      correctionMemory.save(action.records.map(r => direction === "undo" ? { ...r, source: "reverted" } : r));
    }
    manualBefore = undefined;
    clearTimeout(manualTimer);
    typing = undefined;
    updateEditor(selection);
    refresh(0);
    notify(direction === "undo" ? t("已復原上一步。") : t("已重做上一步。"));
  }

  function updatePreferences(value: Preferences): void {
    const previous = saved;
    saved = value;
    if (value.candidates.size !== previous.candidates.size
      || [...value.candidates].some(([reading, word]) => previous.candidates.get(reading) !== word)) {
      renderSuggestions();
    }
  }

  source.addEventListener("beforeinput", (event) => {
    if (composing || event.isComposing) return;
    if (event.cancelable && (event.inputType === "historyUndo" || event.inputType === "historyRedo")) {
      event.preventDefault();
      restore(event.inputType === "historyUndo" ? "undo" : "redo");
      return;
    }
    selectionBeforeInput = readSelection();
  });
  source.addEventListener("keydown", (event) => {
    if (composing || event.isComposing || event.altKey || (!event.ctrlKey && !event.metaKey)) return;
    const key = event.key.toLowerCase();
    if (key !== "z" && key !== "y") return;
    event.preventDefault();
    restore(key === "y" || event.shiftKey ? "redo" : "undo");
  });
  source.addEventListener("input", (event) => {
    const edit = event as InputEvent;
    if (composing || edit.isComposing) renderEditorControls();
    else inputChanged(edit.inputType);
  });
  source.addEventListener("compositionstart", () => {
    compositionSelection = readSelection();
    typing = undefined;
    composing = true;
    refresh();
  });
  source.addEventListener("compositionend", () => {
    composing = false;
    const before = compositionSelection;
    compositionSelection = undefined;
    if (source.value === state.text) refresh();
    else inputChanged("", before);
  });
  for (const button of document.querySelectorAll<HTMLButtonElement>("[data-example]")) {
    button.addEventListener("click", () => {
      const key = button.dataset.example;
      if (key === "random" || key === "english" || key === "zhuyin" || key === "mixed") loadExample(key);
    });
  }
  clear.addEventListener("click", () => {
    if (composing) return;
    typing = undefined;
    flushManualCorrection();
    if (!state.edit("", readSelection())) return;
    localAnalysisPaused = false;
    updateEditor({ start: 0, end: 0 });
    refresh(0);
  });
  undo.addEventListener("click", () => restore("undo"));
  const homophoneModelControl = required<HTMLInputElement>("#homophone-model");
  homophoneModelControl.addEventListener("change", () => {
    options.homophoneModel = homophoneModelControl.checked;
    refresh(0);
  });
  const zhuyinModelControl = required<HTMLInputElement>("#zhuyin-model");
  zhuyinModelControl.addEventListener("change", () => {
    options.zhuyinModel = zhuyinModelControl.checked;
    refresh(0);
  });
  recheck.addEventListener("click", () => {
    if (localAnalysisPaused) return;
    state.resetIgnored();
    refresh(0);
  });
  applyAll.addEventListener("click", () => {
    if (pending || composing) return;
    const applied = visibleSuggestions().filter(s => !s.reviewOnly).flatMap((suggestion) => {
      const replacement = suggestion.replacements[0];
      return replacement === undefined ? [] : [{ suggestion, replacement }];
    });
    const edits = applied.map(({ suggestion: { start, end, original }, replacement }) =>
      ({ start, end, original, replacement }));
    try {
      flushManualCorrection();
      const previous = state.version;
      const before = state.text;
      const selection = state.apply(edits, readSelection());
      if (!selection) return;
      typing = undefined;
      updateEditor(selection);
      rememberCandidates(applied);
      rememberCorrections(previous, before, applied);
      notify(t("已套用 {count} 項修正。", { count: edits.length }));
      refresh(0);
    } catch (error) {
      notify(error instanceof RangeError ? t("修正後會超過字元上限。") : t("文字已更新，正在重新檢查。"));
      if (!(error instanceof RangeError)) refresh(0);
    }
  });
  copy.addEventListener("click", () => {
    if (!state.text || composing) return;
    void (async () => {
      try {
        if (window.ClipboardItem && navigator.clipboard.write) {
          await navigator.clipboard.write([new ClipboardItem({
            "text/plain": new Blob([state.text], { type: "text/plain" }),
            "text/html": new Blob(['<div style="white-space:pre-wrap">' + source.innerHTML + "</div>"], { type: "text/html" }),
          })]);
        } else await navigator.clipboard.writeText(state.text);
        notify(t("已複製文字。"));
      } catch {
        source.focus({ preventScroll: true });
        source.select();
        notify(t("已選取文字，可使用系統複製。"));
      }
    })();
  });
  const settings = required<HTMLDialogElement>("#app-settings");
  const gemini = mountGemini(settings, {
    readDraft: () => composing ? "" : state.text,
    async prepareDraft(text) {
      const { suggestions: rules } = await analyzer.analyze(text, {
        ...options,
      });
      const prepared = restoreZhuyinKeys(text, rules);
      return { text: prepared, rules, preferences: correctionMemory.shareWithGemini()
        ? geminiPreferences(prepared, correctionMemory.records()) : [] };
    },
    showSuggestions(original, corrected, rules) {
      const next = geminiSuggestions(original, corrected, rules);
      clearTimeout(analysisTimer);
      revision++;
      selections.clear();
      if (next.length) state.resetIgnored();
      localAnalysisPaused = true;
      suggestions = next;
      pending = limited = false;
      renderEditorControls();
      renderSuggestions();
      return next.length;
    },
  });
  const correctionMemory = mountCorrectionMemory(required("#correction-memory"), () => {
    if (!correctionMemory.active()) {
      accepted.clear();
      manualBefore = undefined;
      clearTimeout(manualTimer);
    }
    renderSuggestions();
  }, notify);
  const preferences = mountPreferences(
    required("#personal-preferences"), required<HTMLButtonElement>("#account-action"), updatePreferences, notify,
    (session) => {
      gemini.setAccount(session);
      correctionMemory.setAccount(session);
    },
  );
  onLocaleChange(renderSuggestions);
  // Respect browser-restored drafts without persisting any text ourselves.
  updateEditor();
  refresh();
  window.addEventListener("pagehide", () => {
    flushManualCorrection();
    clearTimeout(analysisTimer);
    clearTimeout(notificationTimer);
    revision++;
    notification.hidden = true;
    analyzer.dispose();
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) refresh(0);
  });
}
