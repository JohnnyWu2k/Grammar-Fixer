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
  const fontSizes = ["10px", "13px", "16px", "18px", "24px", "32px", "40px"];
  let typingSize = "3";
  let saved: { start: number; end: number } | undefined;

  function rememberSelection() {
    const sel = getSelection();
    if (!sel?.rangeCount || !editor.contains(sel.anchorNode) || !editor.contains(sel.focusNode)) return;
    saved = { start: editor.selectionStart, end: editor.selectionEnd };
  }
  document.addEventListener("selectionchange", () => {
    if (document.activeElement !== editor) return;
    rememberSelection();
    for (const button of bar.querySelectorAll<HTMLButtonElement>("[data-format]"))
      button.setAttribute("aria-pressed", String(document.queryCommandState(button.dataset.format!)));
    const anchor = getSelection()?.anchorNode;
    const element = anchor instanceof Element ? anchor : anchor?.parentElement;
    size.value = element?.closest("font[size]")?.getAttribute("size") ?? typingSize;
  });
  bar.addEventListener("pointerdown", rememberSelection);

  function focusEditor() {
    const selection = saved ?? { start: editor.value.length, end: editor.value.length };
    editor.focus({ preventScroll: true });
    editor.setSelectionRange(selection.start, selection.end);
    return selection;
  }

  function format(command: string) {
    focusEditor();
    document.execCommand(command);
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
  size.addEventListener("change", () => {
    const selectedSize = size.value;
    const length = editor.value.length;
    const { start, end } = focusEditor();
    if (!length) {
      typingSize = selectedSize;
      editor.style.fontSize = fontSizes[Number(selectedSize) - 1] ?? "";
      return;
    }
    const range = editor.range(start, end);
    if (range.collapsed) range.selectNodeContents(editor);
    const contents = range.extractContents();
    for (const font of contents.querySelectorAll("font[size]")) {
      font.removeAttribute("size");
      if (!font.hasAttributes()) font.replaceWith(...font.childNodes);
    }
    const font = document.createElement("font");
    font.setAttribute("size", selectedSize);
    font.append(contents);
    range.insertNode(font);
    editor.setSelectionRange(start, end);
    changed();
  });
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
