/** Page flow: eased wheel scrolling, blur-in section headings and the hero copy lifting away as the page scrolls.
 * All of it is skipped under reduced motion; touch scrolling, keyboard, scrollbar and anchors stay native. */
const still = (): boolean => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** True when the wheel should scroll something other than the page (a list, a chart, a field). */
function inner(el: EventTarget | null, dy: number): boolean {
  for (let n = el instanceof Element ? el : null; n && n !== document.documentElement; n = n.parentElement) {
    if (n.matches("select,input,textarea,[data-native-scroll]")) return true;
    const oy = getComputedStyle(n).overflowY;
    if ((oy === "auto" || oy === "scroll") && n.scrollHeight > n.clientHeight + 1) {
      if (dy < 0 ? n.scrollTop > 0 : n.scrollTop + n.clientHeight < n.scrollHeight - 1) return true;
    }
  }
  return false;
}

/** Wheel input eases to its target (about 140ms to settle). Anything else that scrolls the page takes over at once. */
function mountWheel(): void {
  if (matchMedia("(pointer: coarse)").matches) return;
  let target = scrollY;
  let set = scrollY;
  let raf = 0;
  let last = 0;
  const stop = () => {
    cancelAnimationFrame(raf);
    raf = 0;
  };
  const step = (t: number) => {
    raf = 0;
    // Someone else moved the page (scrollbar, keys, a scrollIntoView): hand over.
    if (Math.abs(scrollY - set) > 2) return;
    const dt = Math.min(48, t - (last || t - 16));
    last = t;
    const next = set + (target - set) * (1 - Math.exp(-dt / 55));
    set = Math.abs(target - next) < 0.5 ? target : next;
    window.scrollTo({ top: set, behavior: "instant" });
    if (set !== target) raf = requestAnimationFrame(step);
  };
  addEventListener(
    "wheel",
    (e) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      if (inner(e.target, e.deltaY)) return;
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1;
      const max = document.documentElement.scrollHeight - innerHeight;
      if (!raf) {
        target = set = scrollY;
        last = 0;
      }
      target = Math.max(0, Math.min(max, target + e.deltaY * unit));
      e.preventDefault();
      if (!raf) raf = requestAnimationFrame(step);
    },
    { passive: false },
  );
  addEventListener("keydown", stop);
  addEventListener("pointerdown", stop);
  document.addEventListener("viewchange", stop);
}

/** Section labels and headings sharpen in (opacity, 10px rise, 8px blur) once, the label first. */
function mountHeadings(): void {
  const sel = ".view-panel :is(h2.tt,.sec-hd>.label,section>.label,.integ-hd .label)";
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        e.target.classList.add("bl-in");
        io.unobserve(e.target);
      }
    },
    { rootMargin: "0px 0px -8% 0px" },
  );
  const track = (arrived: boolean) => {
    for (const el of document.querySelectorAll<HTMLElement>(`${sel}:not(.bl)`)) {
      el.classList.add("bl");
      el.style.setProperty("--bd", el.previousElementSibling?.matches(".label") ? "70ms" : "0ms");
    }
    for (const el of document.querySelectorAll<HTMLElement>(".bl:not(.bl-in)")) {
      const r = el.getBoundingClientRect();
      // A tab switch brings what is already on screen in with the panel, not a second time.
      if (arrived && r.height > 0 && r.top < innerHeight && r.bottom > 0) el.classList.add("bl-in", "bl-now");
      else io.observe(el);
    }
  };
  track(false);
  document.addEventListener("viewchange", () => track(true));
}

/** The hero copy rises and fades a little as the hero scrolls away. */
function mountHero(): void {
  const hero = document.getElementById("hero");
  const copy = hero?.querySelector<HTMLElement>(".copy");
  if (!hero || !copy) return;
  let queued = false;
  let was = -1;
  const frame = () => {
    queued = false;
    const p = Math.max(0, Math.min(1, scrollY / Math.max(1, hero.offsetHeight)));
    if (p === was || hero.offsetHeight === 0) return;
    was = p;
    copy.style.transform = p ? `translate3d(0,${(p * -48).toFixed(1)}px,0)` : "";
    copy.style.opacity = p ? (1 - p * 0.7).toFixed(3) : "";
  };
  addEventListener(
    "scroll",
    () => {
      if (!queued) requestAnimationFrame(frame);
      queued = true;
    },
    { passive: true },
  );
  frame();
}

export function mountFlow(): void {
  if (still()) return;
  document.body.classList.add("js-flow");
  mountWheel();
  mountHeadings();
  mountHero();
}
