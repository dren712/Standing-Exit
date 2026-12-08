/**
 * 5-tab [data-view] workspace navigation controller.
 * Keeps every existing DOM ID mounted while switching views cleanly and
 * notifying canvas/SVG charts (Lightweight Charts) on resize.
 */

export type ViewId = "overview" | "protect" | "proof" | "integrate" | "replay";

const VALID_VIEWS: readonly ViewId[] = ["overview", "protect", "proof", "integrate", "replay"];

const HASH_ALIASES: Record<string, ViewId> = {
  overview: "overview",
  protect: "protect",
  stockcard: "protect",
  proof: "proof",
  forkcard: "proof",
  integrate: "integrate",
  sdk: "integrate",
  replay: "replay",
};

function parseView(raw: string | null | undefined): ViewId | null {
  if (!raw) return null;
  const key = raw.replace(/^#/, "").trim().toLowerCase();
  if ((VALID_VIEWS as readonly string[]).includes(key)) return key as ViewId;
  return HASH_ALIASES[key] ?? null;
}

const still = (): boolean => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Slides the shared underline under the active tab. */
function moveIndicator(tabs: HTMLButtonElement[], view: ViewId, animate: boolean): void {
  const ind = document.getElementById("tabIndicator");
  const tab = tabs.find((t) => t.dataset.target === view);
  if (!ind || !tab || !tab.offsetWidth) return;
  // The indicator is a fixed 100px bar: position and length are one transform, so nothing lays out.
  const to = `translateX(${tab.offsetLeft + 14}px) scaleX(${((tab.offsetWidth - 28) / 100).toFixed(4)})`;
  // Already heading there (the resize fired by a view switch): leave the slide alone.
  if (ind.style.transform === to) return;
  ind.classList.toggle("no-anim", !animate || still());
  ind.style.transform = to;
}

function panel(view: ViewId): HTMLElement | null {
  return document.querySelector<HTMLElement>(`.view-panel[data-view="${view}"]`);
}

let swapTimer = 0;

/** Old view fades out, new view fades and rises in after a short overlap. A newer switch cancels a pending one. */
function swap(from: ViewId | null, to: ViewId, animate: boolean): void {
  const next = panel(to);
  const panels = [...document.querySelectorAll<HTMLElement>(".view-panel")];
  // The panel on screen, which is not always `from` when two switches land within the overlap.
  const prev = from && from !== to ? (panels.find((p) => !p.hidden && p !== next) ?? null) : null;
  clearTimeout(swapTimer);
  next?.classList.remove("is-leaving", "is-entering");
  const show = () => {
    for (const p of panels) p.hidden = p !== next;
    window.scrollTo({ top: 0, behavior: "instant" });
    window.dispatchEvent(new Event("resize"));
    document.dispatchEvent(new CustomEvent("viewchange", { detail: to }));
  };
  if (!next) return;
  if (!prev || !animate) {
    for (const p of panels) p.classList.remove("is-leaving", "is-entering");
    return show();
  }
  prev.classList.add("is-leaving");
  swapTimer = window.setTimeout(() => {
    prev.classList.remove("is-leaving");
    next.classList.add("is-entering");
    show();
    void next.offsetWidth;
    next.classList.remove("is-entering");
  }, still() ? 60 : 90);
}

function setChrome(tabs: HTMLButtonElement[], view: ViewId): void {
  for (const tab of tabs) {
    const on = tab.dataset.target === view;
    tab.classList.toggle("active", on);
    tab.classList.toggle("on", on);
    tab.setAttribute("aria-selected", on ? "true" : "false");
    tab.tabIndex = on ? 0 : -1;
  }
  for (const a of document.querySelectorAll<HTMLElement>("[data-mtab]")) {
    const on = a.dataset.mtab === view;
    a.classList.toggle("on", on);
    if (on) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  document.getElementById("hdr")?.classList.toggle("over", view === "overview" && scrollY < 8);
}

function wireKeys(tabs: HTMLButtonElement[], go: (v: ViewId) => void): void {
  const list = tabs[0]?.parentElement;
  list?.addEventListener("keydown", (ev) => {
    const i = tabs.indexOf(document.activeElement as HTMLButtonElement);
    const step = ev.key === "ArrowRight" ? 1 : ev.key === "ArrowLeft" ? -1 : 0;
    if (i < 0 || !step) return;
    ev.preventDefault();
    const next = tabs[(i + step + tabs.length) % tabs.length];
    next.focus();
    const target = parseView(next.dataset.target);
    if (target) go(target);
  });
}

export function mountNav(): (view: ViewId) => void {
  const main = document.querySelector<HTMLElement>("main[data-active-view]");
  const tabs = [...document.querySelectorAll<HTMLButtonElement>(".nav-tab[data-target]")];
  let current: ViewId | null = null;

  const activate = (view: ViewId, opts: { animate?: boolean; updateHash?: boolean } = {}): void => {
    if (!main || view === current) return;
    main.dataset.activeView = view;
    setChrome(tabs, view);
    moveIndicator(tabs, view, opts.animate !== false);
    const from = current;
    current = view;
    swap(from, view, opts.animate !== false);
    if (opts.updateHash === false) return;
    try {
      history.replaceState(null, "", `#${view}`);
    } catch {
      // Ignore SecurityError in sandboxed/file origins.
    }
  };

  for (const tab of tabs) {
    tab.addEventListener("click", () => {
      const target = parseView(tab.dataset.target);
      if (target) activate(target);
    });
  }
  // Arrow keys switch at once: keyboard-initiated changes do not animate.
  wireKeys(tabs, (v) => activate(v, { animate: false }));

  document.addEventListener("click", (ev) => {
    const link = (ev.target as HTMLElement | null)?.closest<HTMLElement>("[data-nav], a[href='#stockCard'], a[href='#forkCard']");
    if (!link) return;
    const target = parseView(link.dataset.nav ?? link.getAttribute("href"));
    if (!target) return;
    ev.preventDefault();
    activate(target);
  });

  window.addEventListener("hashchange", () => {
    const target = parseView(window.location.hash);
    if (target) activate(target, { updateHash: false });
  });
  const settle = () => current && (setChrome(tabs, current), moveIndicator(tabs, current, false));
  window.addEventListener("resize", settle);
  window.addEventListener("scroll", () => current && setChrome(tabs, current), { passive: true });
  void document.fonts?.ready.then(settle);

  activate(parseView(window.location.hash) ?? "overview", { animate: false, updateHash: false });
  return (view: ViewId) => activate(view);
}
