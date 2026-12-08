/** Motion helpers: scroll reveals, count-up figures and rolling digits. All collapse under reduced motion. */
const still = (): boolean => matchMedia("(prefers-reduced-motion: reduce)").matches;

function countUp(el: HTMLElement): void {
  const end = Number(el.dataset.count);
  if (!Number.isFinite(end) || still()) return;
  const final = el.textContent ?? "";
  const from = Number(el.dataset.from ?? 0);
  const digits = Number(el.dataset.decimals ?? 0);
  const prefix = el.dataset.prefix ?? "";
  const suffix = el.dataset.suffix ?? "";
  el.setAttribute("aria-label", final);
  const t0 = performance.now();
  const step = (t: number) => {
    const p = Math.min(1, (t - t0) / 1400);
    const v = from + (end - from) * (1 - Math.pow(1 - p, 4));
    el.textContent = p < 1 ? `${v < 0 ? "−" : ""}${prefix}${Math.abs(v).toFixed(digits)}${suffix}` : final;
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** Replaces text so that only the characters that changed roll in (220ms). */
export function rollText(el: HTMLElement, next: string): void {
  const prev = el.dataset.text ?? "";
  if (prev === next) return;
  el.dataset.text = next;
  el.setAttribute("aria-label", next);
  if (still() || !prev || prev.length !== next.length) {
    el.textContent = next;
    return;
  }
  el.innerHTML = [...next]
    .map((ch, i) => (ch === prev[i] ? ch : `<span class="roll" aria-hidden="true"><span>${ch}</span></span>`))
    .join("");
}

/** Stagger delay for the i-th child: the gaps shrink (78, 55, 38ms…) and the total never passes 260ms. */
const stagger = (i: number): number => Math.round(260 * (1 - Math.pow(0.7, i)));

function ownDelay(group: HTMLElement, n: HTMLElement): number {
  let cell: HTMLElement | null = n;
  while (cell && cell.parentElement !== group) cell = cell.parentElement;
  return still() ? 0 : parseFloat(cell?.style.getPropertyValue("--d") ?? "") || 0;
}

/** Segmented controls: one thumb moves under the chosen option (a clip-path reveal) instead of two backgrounds cross-fading. */
function mountSegments(): void {
  for (const seg of document.querySelectorAll<HTMLElement>(".seg")) {
    const sync = () => {
      const on = seg.querySelector<HTMLElement>(":scope > button.on");
      const ok = Boolean(on?.offsetWidth);
      if (on && ok) {
        // Insets of the chosen option inside the 3px track padding; options may differ in width.
        seg.style.setProperty("--seg-l", `${on.offsetLeft - 3}px`);
        seg.style.setProperty("--seg-r", `${seg.clientWidth - 3 - on.offsetLeft - on.offsetWidth}px`);
      }
      if (seg.classList.contains("has-thumb") !== ok) seg.classList.toggle("has-thumb", ok);
      if (ok && !seg.classList.contains("seg-anim")) requestAnimationFrame(() => requestAnimationFrame(() => seg.classList.add("seg-anim")));
    };
    new MutationObserver((records) => {
      if (records.some((r) => r.target !== seg || r.type === "childList")) sync();
    }).observe(seg, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
    document.addEventListener("viewchange", sync);
    new ResizeObserver(sync).observe(seg);
    sync();
  }
}

function observe(): IntersectionObserver {
  return new IntersectionObserver(
    (entries, io) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        const el = e.target as HTMLElement;
        el.classList.add("is-in");
        // A figure starts counting when its own cell starts to appear, not while it is still invisible.
        for (const n of el.querySelectorAll<HTMLElement>("[data-count]")) setTimeout(() => countUp(n), ownDelay(el, n));
        io.unobserve(el);
      }
    },
    { threshold: 0.08, rootMargin: "0px 0px -6% 0px" },
  );
}

/** Reveals sections once as they enter the viewport; children of a group stagger by 60ms. */
export function mountMotion(): void {
  document.body.classList.add("js-motion");
  const io = observe();
  // `arrived` is a tab switch: what is already on screen comes in with the panel, not a second time on its own.
  const track = (arrived = false) => {
    for (const el of document.querySelectorAll<HTMLElement>("[data-reveal]:not(.is-in),[data-reveal-group]:not(.is-in)")) {
      const box = el.getBoundingClientRect();
      if (arrived && box.height > 0 && box.top < innerHeight && box.bottom > 0) {
        el.classList.add("is-in", "rv-now");
        for (const n of el.querySelectorAll<HTMLElement>("[data-count]")) countUp(n);
        continue;
      }
      [...el.children].forEach((c, i) => {
        (c as HTMLElement).style.setProperty("--i", String(i));
        (c as HTMLElement).style.setProperty("--d", `${stagger(i)}ms`);
      });
      io.observe(el);
    }
  };
  track();
  document.addEventListener("viewchange", () => track(true));
  mountSegments();
  new MutationObserver(() => {
    const stats = document.getElementById("heroStats");
    if (!stats?.classList.contains("is-in")) return;
    for (const n of stats.querySelectorAll<HTMLElement>("[data-count]:not([data-done])")) {
      n.dataset.done = "1";
      countUp(n);
    }
  }).observe(document.getElementById("heroStats")!, { childList: true });
}
