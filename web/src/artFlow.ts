/** Section artwork: each image is uncovered top-down once as it enters; wide figures then drift a few pixels
 * against the scroll. The whole figure moves, so the artwork is never cropped or scaled.
 * Transforms are written straight to the element (not via CSS variables) so only that element restyles. */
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
  const drift = figs.filter((f) => f.classList.contains("wide"));
  let queued = false;
  const frame = () => {
    queued = false;
    const vh = innerHeight;
    for (const f of drift) {
      const r = f.getBoundingClientRect();
      if (r.bottom < -100 || r.top > vh + 100) continue;
      // Layout position, so the figure's own offset does not feed back into the next frame.
      const mid = r.top - (Number(f.dataset.dy) || 0) + r.height / 2;
      const p = Math.max(-1, Math.min(1, (mid - vh / 2) / (vh / 2 + r.height / 2)));
      const dy = (p * 18).toFixed(1);
      f.dataset.dy = dy;
      f.style.transform = `translate3d(0,${dy}px,0)`;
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
