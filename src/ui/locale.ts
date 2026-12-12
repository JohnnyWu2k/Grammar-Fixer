import { english } from "./en";

type Values = Readonly<Record<string, string | number>>;
let locale = "zh-Hant";
let markup: Array<() => void> | undefined;

export function t(message: string, values: Values = {}): string {
  const text = locale === "en" && Object.hasOwn(english, message) ? english[message]! : message;
  return text.replace(/\{(\w+)\}/g, (token, name: string) => String(values[name] ?? token));
}

export function onLocaleChange(listener: () => void): void {
  document.addEventListener("grammend:locale", listener);
}

function markupBindings(): Array<() => void> {
  const bindings = [];
  for (const element of document.querySelectorAll("[data-i18n]")) {
    for (const node of element.childNodes) {
      const value = node.textContent ?? "";
      if (node.nodeType === Node.TEXT_NODE && value.trim()) {
        bindings.push(() => { node.textContent = value.replace(value.trim(), () => t(value.trim())); });
      }
    }
    for (const attribute of ["aria-label", "title", "placeholder", "data-placeholder", "content"]) {
      const original = element.getAttribute(attribute);
      if (original) bindings.push(() => element.setAttribute(attribute, t(original)));
    }
  }
  return bindings;
}

export function setLocale(value: string): void {
  locale = value === "en" ? "en" : "zh-Hant";
  document.documentElement.lang = locale;
  markup ??= markupBindings();
  for (const translate of markup) translate();
  document.dispatchEvent(new Event("grammend:locale"));
}

export function suggestionMessage(message: string): string {
  const reading = /^標準注音：([^；]+)(；已依中文用字規則檢查候選。)?$/.exec(message);
  return reading
    ? t("標準注音：{reading}", { reading: reading[1]! }) + t(reading[2] ?? "")
    : t(message);
}
