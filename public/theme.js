// Before the first paint, so a dark phone never flashes the light theme.
const saved = localStorage.getItem("zane-theme");
document.documentElement.dataset.theme =
  saved === "dark" || saved === "light" ? saved : matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
