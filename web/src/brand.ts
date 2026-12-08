/** Per-stock tint: the dominant saturated hue of the stock's logo, set as --brand on an element. */
const cache = new Map<string, Promise<string | null>>();

function dominant(src: string): Promise<string | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onerror = () => resolve(null);
    img.onload = () => {
      try {
        const n = 32;
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = n;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, n, n);
        const px = ctx.getImageData(0, 0, n, n).data;
        const bins = Array.from({ length: 12 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
        for (let i = 0; i < px.length; i += 4) {
          if (px[i + 3] < 200) continue;
          const [r, g, b] = [px[i] / 255, px[i + 1] / 255, px[i + 2] / 255];
          const hi = Math.max(r, g, b);
          const lo = Math.min(r, g, b);
          const chroma = hi - lo;
          const light = (hi + lo) / 2;
          if (chroma < 0.25 || light < 0.15 || light > 0.85) continue;
          const h = hi === r ? ((g - b) / chroma + 6) % 6 : hi === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4;
          const bin = bins[Math.floor(h * 2) % 12];
          bin.w += chroma;
          bin.r += px[i] * chroma;
          bin.g += px[i + 1] * chroma;
          bin.b += px[i + 2] * chroma;
        }
        const best = bins.reduce((a, c) => (c.w > a.w ? c : a));
        if (best.w < n * n * 0.02) return resolve(null);
        resolve(`rgb(${Math.round(best.r / best.w)} ${Math.round(best.g / best.w)} ${Math.round(best.b / best.w)})`);
      } catch {
        resolve(null);
      }
    };
    img.src = src;
  });
}

export function tintFor(el: HTMLElement, symbol: string): void {
  if (el.dataset.brand === symbol) return;
  el.dataset.brand = symbol;
  let colour = cache.get(symbol);
  if (!colour) cache.set(symbol, (colour = dominant(`/logos/stocks/${symbol}.png`)));
  void colour.then((c) => {
    if (el.dataset.brand !== symbol) return;
    if (c) el.style.setProperty("--brand", c);
    else el.style.removeProperty("--brand");
  });
}
