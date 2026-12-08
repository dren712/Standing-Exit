/** Night and day themes. Night is the default; the choice is remembered on this device. */
type Theme = "dark" | "light";

const current = (): Theme => (document.documentElement.dataset.theme === "light" ? "light" : "dark");

function label(btn: HTMLElement): void {
  btn.setAttribute("aria-label", current() === "light" ? "Switch to dark theme" : "Switch to light theme");
}

/** Partner wordmarks with white lettering carry a dark-lettered copy for the day theme. */
function syncLogos(): void {
  const day = current() === "light";
  for (const img of document.querySelectorAll<HTMLImageElement>("img[data-day]")) {
    if (!img.dataset.night) img.dataset.night = img.getAttribute("src") ?? "";
    const want = day ? img.dataset.day! : img.dataset.night;
    if (img.getAttribute("src") !== want) img.setAttribute("src", want);
  }
}

export function mountTheme(): void {
  syncLogos();
  const btn = document.getElementById("themeBtn");
  if (!btn) return;
  label(btn);
  btn.onclick = () => {
    const next: Theme = current() === "light" ? "dark" : "light";
    const root = document.documentElement;
    root.classList.add("theme-anim");
    root.dataset.theme = next;
    try {
      localStorage.setItem("se-theme", next);
    } catch {
      /* private mode: the choice lasts for this visit */
    }
    label(btn);
    syncLogos();
    document.dispatchEvent(new CustomEvent("themechange", { detail: next }));
    setTimeout(() => root.classList.remove("theme-anim"), 350);
  };
}
