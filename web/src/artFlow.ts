/** Section artwork: each image is uncovered top-down once as it enters, then drifts against the scroll.
 * Transforms are written straight to the image (not via CSS variables) so only that element restyles. */
const still = (): boolean => matchMedia("(prefers-reduced-motion: reduce)").matches;

export function mountArtFlow(): void {
  const figs = [...document.querySelectorAll<HTMLElement>(".art-fig")];
  const hero = document.getElementById("heroArt");
  if (still()) {
    for (const f of figs) f.classList.add("is-in");
    return;
  }
  const seen = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        e.target.classList.add("is-in");
        seen.unobserve(e.target);
      }
    },
    { rootMargin: "0px 0px -10% 0px" },
  );
  for (const f of figs) seen.observe(f);
  let queued = false;
  const frame = () => {
    queued = false;
    const vh = innerHeight;
    for (const f of figs) {
      const r = f.getBoundingClientRect();
      if (r.bottom < -100 || r.top > vh + 100) continue;
      const p = Math.max(-1, Math.min(1, (r.top + r.height / 2 - vh / 2) / (vh / 2 + r.height / 2)));
      const t = `translate3d(0,${(p * -5).toFixed(2)}%,0) scale(1.04)`;
      for (const img of f.querySelectorAll<HTMLElement>("img")) img.style.transform = t;
    }
    if (hero) {
      const hp = Math.min(1, scrollY / Math.max(1, vh));
      hero.style.transform = hp > 0 ? `translate3d(0,${(hp * 8).toFixed(2)}%,0) scale(${(1 + hp * 0.04).toFixed(4)})` : "";
    }
  };
  const ask = () => {
    if (!queued) requestAnimationFrame(frame);
    queued = true;
  };
  addEventListener("scroll", ask, { passive: true });
  addEventListener("resize", ask);
  frame();
}
