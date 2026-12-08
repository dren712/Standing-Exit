/** Liquid glass on the Protect ticket.
 *
 * A rounded-rectangle SDF gives the card a bevelled rim. The backdrop (the theme's panel colour, a faint
 * brand glow and hairlines that show the bending) is drawn in the shader and refracted near the rim with a
 * small per-channel split; a Fresnel edge and a highlight that eases toward the pointer sit on top.
 * The canvas sits behind the ticket's content (negative z-index in an isolated card), so layout never moves.
 * Draws only when something changes (pointer, size, theme), never while hidden or off screen.
 * No WebGL: a CSS sheen follows the pointer instead. Reduced motion: one still frame, no pointer tracking. */

const VERT = "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}";

const FRAG = `
precision highp float;
uniform vec2 uRes;
uniform vec2 uLight;
uniform float uR;
uniform float uDpr;
uniform float uDark;
uniform vec3 uBase;
uniform vec3 uFrost;
uniform vec3 uInk;
uniform vec3 uBrand;

float box(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r;
}

vec3 behind(vec2 px) {
  vec2 uv = px / uRes;
  vec2 c = uv - vec2(.92, -.04);
  vec3 col = uBase + uBrand * exp(-dot(c, c) * 3.2) * mix(.07, .14, uDark);
  float d = (px.x - px.y) / (16. * uDpr);
  col = mix(col, uInk, smoothstep(.9, 1., abs(fract(d) - .5) * 2.) * mix(.035, .05, uDark));
  return col;
}

void main() {
  vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec2 hs = uRes * .5;
  vec2 p = px - hs;
  vec2 b = hs - .5;
  float d = box(p, b, uR);
  if (d > .5) { gl_FragColor = vec4(0.); return; }
  vec2 g = vec2(box(p + vec2(1, 0), b, uR) - box(p - vec2(1, 0), b, uR), box(p + vec2(0, 1), b, uR) - box(p - vec2(0, 1), b, uR));
  float gl = length(g);
  vec2 n = gl > 1e-3 ? g / gl : vec2(0.);
  float k = clamp(1. + d / (30. * uDpr), 0., 1.);
  float slope = k * k * k;
  vec2 off = -n * slope * 38. * uDpr;
  vec3 col = vec3(behind(px + off * 1.16).r, behind(px + off).g, behind(px + off * .84).b);
  col = mix(col, uFrost, .22);
  float rim = smoothstep(-2. * uDpr, 0., d);
  float top = rim * clamp(-n.y, 0., 1.);
  float low = rim * clamp(n.y, 0., 1.);
  col += vec3(1.) * (rim * .08 + slope * .05 + top * .28) * mix(.7, 1., uDark);
  col = mix(col, uInk, low * mix(.10, .0, uDark));
  vec2 L = uLight;
  float s = exp(-dot(px - L, px - L) / (2. * pow(150. * uDpr, 2.)));
  col += mix(vec3(1.), uBrand, .12) * s * (.03 + slope * .22) * mix(.8, 1., uDark);
  float a = 1. - smoothstep(-.5, .5, d);
  gl_FragColor = vec4(col * a, a);
}`;

const still = (): boolean => matchMedia("(prefers-reduced-motion: reduce)").matches;

function rgb(v: string): [number, number, number] {
  const m = v.trim().match(/^#([0-9a-f]{6})$/i);
  if (m) {
    const n = parseInt(m[1], 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  const c = v.match(/[\d.]+/g);
  return c && c.length >= 3 ? [Number(c[0]) / 255, Number(c[1]) / 255, Number(c[2]) / 255] : [0.5, 0.5, 0.5];
}

function cssSheen(host: HTMLElement): void {
  const sheen = document.createElement("span");
  sheen.className = "lg-sheen";
  sheen.setAttribute("aria-hidden", "true");
  host.prepend(sheen);
  host.classList.add("lg-css");
  if (still()) return;
  host.addEventListener("pointermove", (e) => {
    const r = host.getBoundingClientRect();
    sheen.style.setProperty("--mx", `${e.clientX - r.left}px`);
    sheen.style.setProperty("--my", `${e.clientY - r.top}px`);
    sheen.classList.add("on");
  });
  host.addEventListener("pointerleave", () => sheen.classList.remove("on"));
}

export function mountGlass(host: HTMLElement | null): void {
  if (!host) return;
  host.classList.add("lg-host");
  const canvas = document.createElement("canvas");
  canvas.className = "lg-canvas";
  canvas.setAttribute("aria-hidden", "true");
  const gl = canvas.getContext("webgl", { premultipliedAlpha: true, antialias: false, alpha: true });
  if (!gl) return cssSheen(host);
  const shader = (type: number, src: string): WebGLShader | null => {
    const s = gl.createShader(type);
    if (!s) return null;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
  };
  const vs = shader(gl.VERTEX_SHADER, VERT);
  const fs = shader(gl.FRAGMENT_SHADER, FRAG);
  const prog = gl.createProgram();
  if (!vs || !fs || !prog) return cssSheen(host);
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return cssSheen(host);
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, "p");
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const u = (n: string) => gl.getUniformLocation(prog, n);
  const U = { res: u("uRes"), light: u("uLight"), r: u("uR"), dpr: u("uDpr"), dark: u("uDark"), base: u("uBase"), frost: u("uFrost"), ink: u("uInk"), brand: u("uBrand") };

  let dpr = 1;
  let radius = 16;
  let shown = false;
  // Light position in CSS px from the card's top-left; null rests it top-right.
  let at: [number, number] | null = null;
  let aim: [number, number] | null = null;
  let raf = 0;

  const palette = () => {
    const cs = getComputedStyle(host);
    radius = parseFloat(cs.borderTopLeftRadius) || 16;
    gl.uniform3fv(U.base, rgb(cs.getPropertyValue("--deep")));
    gl.uniform3fv(U.frost, rgb(cs.getPropertyValue("--raised")));
    gl.uniform3fv(U.ink, rgb(cs.getPropertyValue("--paper")));
    gl.uniform3fv(U.brand, rgb(cs.getPropertyValue("--rise")));
    gl.uniform1f(U.dark, document.documentElement.dataset.theme === "light" ? 0 : 1);
  };
  const size = (): boolean => {
    dpr = Math.min(2, devicePixelRatio || 1);
    const w = Math.round(host.clientWidth * dpr);
    const h = Math.round(host.clientHeight * dpr);
    if (!w || !h) return false;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      gl.viewport(0, 0, w, h);
    }
    return true;
  };
  const rest = (): [number, number] => [host.clientWidth * 0.86, -host.clientHeight * 0.04];
  const draw = () => {
    if (!size()) return;
    const l = at ?? rest();
    gl.uniform2f(U.res, canvas.width, canvas.height);
    gl.uniform2f(U.light, l[0] * dpr, l[1] * dpr);
    gl.uniform1f(U.r, radius * dpr);
    gl.uniform1f(U.dpr, dpr);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  const frame = () => {
    raf = 0;
    const goal = aim ?? rest();
    const cur = at ?? rest();
    const dx = goal[0] - cur[0];
    const dy = goal[1] - cur[1];
    const near = Math.abs(dx) + Math.abs(dy) < 0.5;
    at = near ? (aim ? goal : null) : [cur[0] + dx * 0.16, cur[1] + dy * 0.16];
    draw();
    if (!near) kick();
  };
  function kick(): void {
    if (!raf && shown && document.visibilityState === "visible") raf = requestAnimationFrame(frame);
  }

  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    cancelAnimationFrame(raf);
    canvas.remove();
    host.removeAttribute("data-gl");
    cssSheen(host);
  });
  host.prepend(canvas);
  host.dataset.gl = "on";
  palette();
  // Resizing a canvas clears it, so the redraw happens in the same callback.
  new ResizeObserver(draw).observe(host);
  new IntersectionObserver(([e]) => {
    shown = Boolean(e?.isIntersecting);
    if (shown) draw();
  }).observe(host);
  new MutationObserver(() => {
    palette();
    draw();
  }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  if (still()) return;
  host.addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch") return;
    const r = host.getBoundingClientRect();
    aim = [e.clientX - r.left, e.clientY - r.top];
    kick();
  });
  host.addEventListener("pointerleave", () => {
    aim = null;
    kick();
  });
  document.addEventListener("visibilitychange", kick);
}
