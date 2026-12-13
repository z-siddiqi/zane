const STORAGE_KEY = "zane-theme";
const themes = ["system", "light", "dark"] as const;
export type Theme = (typeof themes)[number];

class ThemeStore {
  current = $state<Theme>("system");
  #dark = typeof window !== "undefined" ? window.matchMedia("(prefers-color-scheme: dark)") : null;

  constructor() {
    if (!this.#dark) return;
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "dark" || saved === "light") this.current = saved;
    this.#dark.addEventListener("change", this.#apply);
    import.meta.hot?.dispose(() => this.#dark?.removeEventListener("change", this.#apply));
    this.#apply();
  }

  set(theme: Theme) {
    this.current = theme;
    localStorage.setItem(STORAGE_KEY, theme);
    this.#apply();
  }

  cycle() {
    this.set(themes[(themes.indexOf(this.current) + 1) % themes.length]);
  }

  #apply = () => {
    const system = this.#dark?.matches ? "dark" : "light";
    document.documentElement.dataset.theme = this.current === "system" ? system : this.current;
  };
}

export const theme = new ThemeStore();
