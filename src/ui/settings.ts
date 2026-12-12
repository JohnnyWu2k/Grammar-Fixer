import { setLocale } from "./locale";

export function mountSettings() {
  const panel = document.querySelector<HTMLDialogElement>("#app-settings")!;
  const trigger = document.querySelector<HTMLButtonElement>("#settings-toggle")!;
  const language = document.querySelector<HTMLSelectElement>("#interface-language")!;
  const themes = document.querySelectorAll<HTMLInputElement>('input[name="app-theme"]');

  function read(key: string): string | null {
    try { return localStorage.getItem(key); } catch { return null; }
  }
  function store(key: string, value: string): void {
    try { localStorage.setItem(key, value); } catch { /* Settings still work until reload. */ }
  }

  trigger.addEventListener("click", () => panel.showModal());
  document.querySelector("#settings-close")!.addEventListener("click", () => panel.close());
  const languageKey = "grammend.interface-language";
  language.value = read(languageKey) === "en" ? "en" : "zh-Hant";
  setLocale(language.value);
  language.addEventListener("change", () => {
    setLocale(language.value);
    store(languageKey, language.value);
  });

  const themeKey = "grammend.theme";
  const savedTheme = read(themeKey);
  const selectedTheme = [...themes].find((control) => control.value === savedTheme) ?? themes[0];
  if (selectedTheme) {
    selectedTheme.checked = true;
    document.documentElement.dataset.theme = selectedTheme.value;
  }
  for (const control of themes) control.addEventListener("change", () => {
    if (!control.checked) return;
    document.documentElement.dataset.theme = control.value;
    store(themeKey, control.value);
  });
}
