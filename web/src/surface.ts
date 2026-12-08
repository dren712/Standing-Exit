/** Pointer light on glass surfaces (--mx/--my) and aria-pressed on segmented chips. */
const GLASS = ".ticket,.mock,.who-grid article";

function trackPointer(): void {
  if (!matchMedia("(hover: hover) and (pointer: fine)").matches) return;
  let raf = 0;
  let last: PointerEvent | null = null;
  document.addEventListener(
    "pointermove",
    (ev) => {
      last = ev;
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const el = (last?.target as Element | null)?.closest<HTMLElement>(GLASS);
        if (!el || !last) return;
        const r = el.getBoundingClientRect();
        el.style.setProperty("--mx", `${(((last.clientX - r.left) / r.width) * 100).toFixed(1)}%`);
        el.style.setProperty("--my", `${(((last.clientY - r.top) / r.height) * 100).toFixed(1)}%`);
      });
    },
    { passive: true },
  );
}

function syncPressed(group: Element): void {
  for (const b of group.querySelectorAll<HTMLButtonElement>(":scope > button")) {
    const on = b.classList.contains("on") ? "true" : "false";
    if (b.getAttribute("aria-pressed") !== on) b.setAttribute("aria-pressed", on);
  }
}

export function mountSurface(): void {
  trackPointer();
  for (const group of document.querySelectorAll(".seg[role=group]")) {
    syncPressed(group);
    new MutationObserver(() => syncPressed(group)).observe(group, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
  }
}
