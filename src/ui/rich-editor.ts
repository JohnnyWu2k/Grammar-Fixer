import { diffChars } from "diff";

// Keep proofreader offsets in plain UTF-16 text, including literal newlines.
export class RichEditor extends HTMLElement {
  get value() { return this.textContent ?? ""; }
  set value(value: string) {
    const parts = diffChars(this.value, value, { timeout: 50 });
    if (!parts) { this.textContent = value; return; }
    let offset = 0;
    for (const part of parts) {
      if (part.removed) this.range(offset, offset + part.value.length).deleteContents();
      else {
        if (part.added) this.range(offset, offset).insertNode(document.createTextNode(part.value));
        offset += part.value.length;
      }
    }
  }
  range(start: number, end: number) {
    const r = document.createRange();
    r.selectNodeContents(this);
    r.collapse(false);
    const walker = document.createTreeWalker(this, NodeFilter.SHOW_TEXT);
    let offset = 0, found = false;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const next = offset + node.textContent!.length;
      if (!found && start <= next) { r.setStart(node, start - offset); found = true; }
      if (end <= next) { r.setEnd(node, end - offset); break; }
      offset = next;
    }
    return r;
  }
  private offset(end: boolean) {
    const sel = getSelection();
    if (!sel?.rangeCount || !this.contains(sel.anchorNode)) return this.value.length;
    const current = sel.getRangeAt(0);
    const prefix = current.cloneRange();
    prefix.selectNodeContents(this);
    prefix.setEnd(end ? current.endContainer : current.startContainer, end ? current.endOffset : current.startOffset);
    return prefix.toString().length;
  }
  get selectionStart() { return this.offset(false); }
  get selectionEnd() { return this.offset(true); }
  get selectionDirection() { return "none" as const; }
  setSelectionRange(start: number, end: number, _direction?: string) {
    const sel = getSelection();
    sel?.removeAllRanges();
    sel?.addRange(this.range(start, end));
  }
  select() { this.setSelectionRange(0, this.value.length); }
}

customElements.define("rich-editor", RichEditor);

export function mountFormatting(editor: RichEditor, changed: () => void) {
  const bar = document.querySelector<HTMLElement>("#format-tools")!;
  const size = bar.querySelector("select")!;
  let saved: Range | undefined;
  document.addEventListener("selectionchange", () => {
    const sel = getSelection();
    if (!sel?.rangeCount || !editor.contains(sel.anchorNode) || !editor.contains(sel.focusNode)) return;
    saved = sel.getRangeAt(0).cloneRange();
    for (const button of bar.querySelectorAll<HTMLButtonElement>("[data-format]"))
      button.setAttribute("aria-pressed", String(document.queryCommandState(button.dataset.format!)));
    size.value = document.queryCommandValue("fontSize") || "3";
  });
  function format(command: string, value?: string) {
    editor.focus();
    if (saved && editor.contains(saved.commonAncestorContainer)) {
      getSelection()?.removeAllRanges();
      getSelection()?.addRange(saved);
    }
    document.execCommand(command, false, value);
    changed();
  }
  for (const button of bar.querySelectorAll<HTMLButtonElement>("[data-format]")) {
    button.onmousedown = e => e.preventDefault();
    button.onclick = () => format(button.dataset.format!);
  }
  editor.addEventListener("keydown", event => {
    if ((!event.ctrlKey && !event.metaKey) || event.altKey || event.isComposing) return;
    const command = ({ b: "bold", i: "italic", u: "underline" } as Record<string, string>)[event.key.toLowerCase()];
    if (command) { event.preventDefault(); document.execCommand(command); changed(); }
  });
  size.onchange = () => format("fontSize", size.value);
  function insert(text: string) {
    const start = editor.selectionStart;
    const range = editor.range(start, editor.selectionEnd);
    range.deleteContents();
    range.insertNode(document.createTextNode(text));
    if (editor.value.endsWith("\n") && editor.lastElementChild?.tagName !== "BR") {
      editor.append(document.createElement("br"));
    }
    editor.setSelectionRange(start + text.length, start + text.length);
    editor.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
  }
  editor.onbeforeinput = e => {
    if (["insertParagraph", "insertLineBreak"].includes(e.inputType)) { e.preventDefault(); insert("\n"); }
  };
  editor.onpaste = e => { e.preventDefault(); insert((e.clipboardData?.getData("text/plain") ?? "").replace(/\r\n?/g, "\n")); };
  editor.ondrop = e => e.preventDefault();
}
