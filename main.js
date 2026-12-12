import * as THREE from "three";

const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const $ = (s) => document.querySelector(s);
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (t) => t * t * (3 - 2 * t);
const range = (p, a, b) => clamp((p - a) / (b - a));

/* Lighter mode for phones and slower machines: fewer fog layers, smaller textures,
   lower resolution. ?lite / ?full in the address force one or the other. */
const QS = new URLSearchParams(location.search);
const LITE = QS.has("lite") ? true : QS.has("full") ? false : (() => {
  const phone = window.matchMedia("(pointer: coarse)").matches && Math.min(screen.width, screen.height) < 900;
  const fewCores = (navigator.hardwareConcurrency || 8) <= 4;
  const lowMem = (navigator.deviceMemory || 8) <= 4;
  return phone || fewCores || lowMem;
})();
const Q = LITE
  ? { mist: 0.45, dust: 260, maxRatio: 1.25, tableScale: 0.5, aa: false, seg: 0.5 }
  : { mist: 1, dust: 700, maxRatio: 1.6, tableScale: 1, aa: true, seg: 1 };
document.documentElement.classList.toggle("is-lite", LITE);
function rng(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ==========================================================================
   Scene constants (metres). The table runs away from the viewer along -z.
   ========================================================================== */
const TABLE_W = 2.6, TABLE_LEN = 24, TABLE_Y = 0.78, TABLE_NEAR = 0;
const TABLE_FAR = TABLE_NEAR - TABLE_LEN;
const HEAD_Z = TABLE_FAR - 0.5;   // the throne sits right at the end of the table
const FIG_Z = TABLE_FAR + 0.06;   // you, forearms resting on the end of the table
const WALL_Z = -31;
const FOG_START = new THREE.Color(0x1b1f24);
const FOG_DEEP = new THREE.Color(0x474e56);

/* ==========================================================================
   Procedural textures
   ========================================================================== */
function makeCanvas(w, h) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  return [c, c.getContext("2d")];
}
// Fine grain without reading pixels back (which is what made the hall slow to build):
// a tile of positive noise is added ("lighter") and a tile of negative noise subtracted
// ("difference"), both drawn by the canvas itself. Tiles are made once per strength.
const grainTiles = new Map();
function grainTile(amount) {
  if (grainTiles.has(amount)) return grainTiles.get(amount);
  const S = 512, r = rng(99 + amount);
  const [pc, px] = makeCanvas(S, S), [mc, mx] = makeCanvas(S, S);
  const pi = px.createImageData(S, S), mi = mx.createImageData(S, S);
  for (let i = 0; i < S * S * 4; i += 4) {
    const n = (r() - 0.5) * amount, up = n > 0 ? n : 0, down = n < 0 ? -n : 0;
    pi.data[i] = pi.data[i + 1] = pi.data[i + 2] = up; pi.data[i + 3] = 255;
    mi.data[i] = mi.data[i + 1] = mi.data[i + 2] = down; mi.data[i + 3] = 255;
  }
  px.putImageData(pi, 0, 0); mx.putImageData(mi, 0, 0);
  const t = { plus: pc, minus: mc };
  grainTiles.set(amount, t);
  return t;
}
function grain(ctx, w, h, amount, rand) {
  const t = grainTile(amount);
  const ox = (rand() * 512) | 0, oy = (rand() * 512) | 0;
  ctx.save();
  for (const [tile, op] of [[t.plus, "lighter"], [t.minus, "difference"]]) {
    const pat = ctx.createPattern(tile, "repeat");
    pat.setTransform(new DOMMatrix([1, 0, 0, 1, -ox, -oy]));
    ctx.globalCompositeOperation = op;
    ctx.fillStyle = pat;
    ctx.fillRect(0, 0, w, h);
  }
  ctx.restore();
}
function blob(ctx, x, y, r, color) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, color);
  g.addColorStop(1, color.replace(/[\d.]+\)$/, "0)"));
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
}

// Ancient bronze-and-stone table top with an etched border, meanders and medallions
function tableTextures(maxAniso) {
  const W = 640, H = 5632, rand = rng(7);
  const [c, x] = makeCanvas(W, H);
  const [b, bx] = makeCanvas(W, H);
  x.fillStyle = "#3a3833"; x.fillRect(0, 0, W, H);
  bx.fillStyle = "#808080"; bx.fillRect(0, 0, W, H);

  for (let i = 0; i < 520; i++) {
    const k = rand();
    const col = k < 0.5 ? `rgba(8,8,7,${0.1 + rand() * 0.28})`
      : k < 0.82 ? `rgba(128,120,104,${0.05 + rand() * 0.12})`
      : `rgba(76,98,92,${0.05 + rand() * 0.1})`;
    blob(x, rand() * W, rand() * H, 30 + rand() * 230, col);
  }
  x.lineCap = "round";
  for (let i = 0; i < 2600; i++) {                       // long grain / casting streaks
    const x0 = rand() * W, y0 = rand() * H, len = 40 + rand() * 420;
    x.strokeStyle = rand() < 0.6 ? `rgba(10,10,9,${0.03 + rand() * 0.06})` : `rgba(170,160,140,${0.02 + rand() * 0.05})`;
    x.lineWidth = 0.5 + rand() * 1.4;
    x.beginPath(); x.moveTo(x0, y0); x.lineTo(x0 + (rand() - 0.5) * 10, y0 + len); x.stroke();
  }
  for (let i = 0; i < 1100; i++) {                       // fine scratches
    const x0 = rand() * W, y0 = rand() * H, a = rand() * Math.PI * 2, len = 4 + rand() * 36;
    x.strokeStyle = `rgba(205,195,172,${0.04 + rand() * 0.1})`;
    x.lineWidth = 0.6;
    x.beginPath(); x.moveTo(x0, y0); x.lineTo(x0 + Math.cos(a) * len, y0 + Math.sin(a) * len); x.stroke();
  }

  function engrave(build, w = 3) {
    x.save(); x.translate(1.3, 1.3); x.beginPath(); build(x);
    x.strokeStyle = "rgba(210,196,160,0.17)"; x.lineWidth = w; x.stroke(); x.restore();
    x.beginPath(); build(x); x.strokeStyle = "rgba(13,12,10,0.86)"; x.lineWidth = w; x.stroke();
    bx.beginPath(); build(bx); bx.strokeStyle = "#000"; bx.lineWidth = w + 1; bx.stroke();
  }
  engrave((g) => g.rect(22, 22, W - 44, H - 44), 3);
  engrave((g) => g.rect(40, 40, W - 80, H - 80), 2);
  engrave((g) => g.rect(86, 86, W - 172, H - 172), 1.6);
  // meander bands along both long edges
  for (const side of [1, -1]) {
    const x0 = side > 0 ? 48 : W - 48;
    engrave((g) => {
      for (let y = 56; y < H - 80; y += 30) {
        g.moveTo(x0, y); g.lineTo(x0 + side * 26, y); g.lineTo(x0 + side * 26, y + 20);
        g.lineTo(x0 + side * 9, y + 20); g.lineTo(x0 + side * 9, y + 10); g.lineTo(x0 + side * 17, y + 10);
      }
    }, 1.6);
  }
  // medallions down the spine, joined by a double line and diamonds
  const cx = W / 2, R = 168, centres = [];
  for (let cy = 560; cy < H - 380; cy += 900) centres.push(cy);
  centres.forEach((cy, i) => {
    engrave((g) => g.arc(cx, cy, R, 0, Math.PI * 2), 3);
    engrave((g) => g.arc(cx, cy, R - 20, 0, Math.PI * 2), 1.5);
    engrave((g) => g.arc(cx, cy, 58, 0, Math.PI * 2), 2);
    engrave((g) => g.arc(cx, cy, 12, 0, Math.PI * 2), 1.5);
    engrave((g) => {
      const n = 16;
      for (let k = 0; k <= n * 2; k++) {
        const a = (k / (n * 2)) * Math.PI * 2 - Math.PI / 2, r = k % 2 ? 92 : R - 22;
        k ? g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r) : g.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      }
    }, 1.4);
    engrave((g) => {
      for (let k = 0; k < 72; k++) {
        const a = (k / 72) * Math.PI * 2;
        g.moveTo(cx + Math.cos(a) * (R - 18), cy + Math.sin(a) * (R - 18));
        g.lineTo(cx + Math.cos(a) * (R - 4), cy + Math.sin(a) * (R - 4));
      }
    }, 1);
    const next = centres[i + 1];
    const from = cy + R + 10, to = next ? next - R - 10 : H - 120;
    engrave((g) => { g.moveTo(cx - 6, from); g.lineTo(cx - 6, to); g.moveTo(cx + 6, from); g.lineTo(cx + 6, to); }, 1.4);
    if (next) {
      const my = (cy + next) / 2;
      engrave((g) => { g.moveTo(cx, my - 46); g.lineTo(cx + 30, my); g.lineTo(cx, my + 46); g.lineTo(cx - 30, my); g.closePath(); }, 2);
    }
  });
  engrave((g) => { g.moveTo(cx - 6, 120); g.lineTo(cx - 6, centres[0] - R - 10); g.moveTo(cx + 6, 120); g.lineTo(cx + 6, centres[0] - R - 10); }, 1.4);

  const edge = x.createLinearGradient(0, 0, W, 0);
  edge.addColorStop(0, "rgba(0,0,0,0.55)"); edge.addColorStop(0.1, "rgba(0,0,0,0)");
  edge.addColorStop(0.9, "rgba(0,0,0,0)"); edge.addColorStop(1, "rgba(0,0,0,0.55)");
  x.fillStyle = edge; x.fillRect(0, 0, W, H);
  let [mc, mx, bc, bx2, w2, h2] = [c, x, b, bx, W, H];
  if (Q.tableScale < 1) {                       // lighter mode: half-size table textures
    w2 = Math.round(W * Q.tableScale); h2 = Math.round(H * Q.tableScale);
    [mc, mx] = makeCanvas(w2, h2); mx.drawImage(c, 0, 0, w2, h2);
    [bc, bx2] = makeCanvas(w2, h2); bx2.drawImage(b, 0, 0, w2, h2);
  }
  grain(mx, w2, h2, 22, rand);
  grain(bx2, w2, h2, 14, rand);

  const map = new THREE.CanvasTexture(mc);
  map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = maxAniso;
  const bump = new THREE.CanvasTexture(bc);
  bump.anisotropy = maxAniso;
  return { map, bump };
}

function floorTexture(maxAniso) {
  const S = 1024, rand = rng(21), [c, x] = makeCanvas(S, S);
  x.fillStyle = "#141619"; x.fillRect(0, 0, S, S);
  const n = 4, t = S / n;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const v = 22 + Math.floor(rand() * 12);
    x.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
    x.fillRect(i * t + 3, j * t + 3, t - 6, t - 6);
    for (let k = 0; k < 6; k++) blob(x, i * t + rand() * t, j * t + rand() * t, 20 + rand() * 90, `rgba(0,0,0,${0.1 + rand() * 0.2})`);
  }
  x.strokeStyle = "rgba(150,155,160,0.05)";
  for (let k = 0; k < 40; k++) {
    x.beginPath(); let px = rand() * S, py = rand() * S; x.moveTo(px, py);
    for (let s = 0; s < 6; s++) { px += (rand() - 0.5) * 60; py += (rand() - 0.5) * 60; x.lineTo(px, py); }
    x.stroke();
  }
  grain(x, S, S, 16, rand);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = maxAniso;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(10, 14);
  return tex;
}

function pillarTexture() {
  const W = 256, H = 512, rand = rng(5), [c, x] = makeCanvas(W, H);
  const flutes = 12, fw = W / flutes;
  for (let i = 0; i < flutes; i++) {
    const g = x.createLinearGradient(i * fw, 0, (i + 1) * fw, 0);
    g.addColorStop(0, "#121417"); g.addColorStop(0.5, "#2b2f34"); g.addColorStop(1, "#121417");
    x.fillStyle = g; x.fillRect(i * fw, 0, fw, H);
  }
  for (let k = 0; k < 60; k++) blob(x, rand() * W, rand() * H, 20 + rand() * 60, `rgba(0,0,0,${0.1 + rand() * 0.25})`);
  grain(x, W, H, 14, rand);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(2, 5);
  return tex;
}

// Carved chair back: arched frame, lower panel, and a sigil unique to each seat
function chairTexture(seed, head) {
  const W = 256, H = 768, rand = rng(seed), [c, x] = makeCanvas(W, H);
  x.fillStyle = head ? "#2b2924" : "#25241f"; x.fillRect(0, 0, W, H);
  for (let i = 0; i < 40; i++) blob(x, rand() * W, rand() * H, 20 + rand() * 90, rand() < 0.6 ? `rgba(0,0,0,${0.15 + rand() * 0.2})` : `rgba(120,112,96,${0.06 + rand() * 0.08})`);
  const carve = (build, w, light = "rgba(210,196,160,0.18)") => {
    x.save(); x.translate(1, 1); x.beginPath(); build(); x.strokeStyle = light; x.lineWidth = w; x.stroke(); x.restore();
    x.beginPath(); build(); x.strokeStyle = "rgba(10,9,8,0.85)"; x.lineWidth = w; x.stroke();
  };
  const arch = (i) => { x.moveTo(i, H - i); x.lineTo(i, 200); x.quadraticCurveTo(i, 120 + i * 0.6, W / 2, 46 + i * 1.4); x.quadraticCurveTo(W - i, 120 + i * 0.6, W - i, 200); x.lineTo(W - i, H - i); };
  carve(() => arch(14), 3);
  carve(() => arch(28), 1.5);
  carve(() => x.rect(40, 470, W - 80, H - 520), 2);
  carve(() => x.rect(54, 484, W - 108, H - 548), 1.2);
  carve(() => { x.moveTo(54, 484); x.lineTo(W - 54, H - 64); x.moveTo(W - 54, 484); x.lineTo(54, H - 64); }, 1);

  const cy = 290, R = head ? 78 : 62, brass = head ? "rgba(196,170,112,0.85)" : "rgba(185,160,108,0.55)";
  carve(() => x.arc(W / 2, cy, R, 0, Math.PI * 2), 2.4);
  carve(() => x.arc(W / 2, cy, R - 12, 0, Math.PI * 2), 1.2);
  x.strokeStyle = brass; x.lineWidth = head ? 2.4 : 2;
  const pts = [], n = 6 + Math.floor(rand() * 3);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rand() * 0.3, r = (R - 18) * (0.45 + rand() * 0.55);
    pts.push([W / 2 + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  x.beginPath();
  for (let i = 0; i < 4 + Math.floor(rand() * 3); i++) {
    const p = pts[Math.floor(rand() * n)], q = pts[Math.floor(rand() * n)];
    x.moveTo(p[0], p[1]); x.lineTo(q[0], q[1]);
  }
  x.moveTo(W / 2, cy - (R - 18)); x.lineTo(W / 2, cy + (R - 18));
  x.stroke();
  pts.slice(0, 3).forEach((p) => { x.beginPath(); x.arc(p[0], p[1], 3.5, 0, Math.PI * 2); x.stroke(); });
  if (head) {
    for (let k = 0; k < 48; k++) {
      const a = (k / 48) * Math.PI * 2;
      x.beginPath(); x.moveTo(W / 2 + Math.cos(a) * (R + 6), cy + Math.sin(a) * (R + 6));
      x.lineTo(W / 2 + Math.cos(a) * (R + (k % 4 ? 12 : 20)), cy + Math.sin(a) * (R + (k % 4 ? 12 : 20))); x.stroke();
    }
  }
  grain(x, W, H, 18, rand);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function cloudTexture(seed) {
  const S = 256, rand = rng(seed), [c, x] = makeCanvas(S, S);
  for (let i = 0; i < 34; i++) {
    const a = rand() * Math.PI * 2, d = rand() * 62;
    blob(x, S / 2 + Math.cos(a) * d, S / 2 + Math.sin(a) * d * 0.7, 26 + rand() * 66, `rgba(255,255,255,${0.08 + rand() * 0.14})`);
  }
  for (let i = 0; i < 40; i++) blob(x, rand() * S, rand() * S, 6 + rand() * 18, `rgba(255,255,255,${0.04 + rand() * 0.06})`);
  x.globalCompositeOperation = "destination-in";
  const g = x.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(0.55, "rgba(255,255,255,0.75)"); g.addColorStop(1, "rgba(255,255,255,0)");
  x.fillStyle = g; x.fillRect(0, 0, S, S);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const FIGURE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-100 -210 200 280" width="400" height="560">
<defs><linearGradient id="f" x1="0" x2="1"><stop offset="0" stop-color="#0e1013"/><stop offset=".65" stop-color="#1e2227"/><stop offset="1" stop-color="#4c535a"/></linearGradient></defs>
<path d="M-56,-100 C-72,-60 -68,-10 -54,70 L-38,70 C-46,-10 -48,-60 -44,-96 Z" fill="#0c0e11"/>
<path d="M56,-100 C72,-60 68,-10 54,70 L38,70 C46,-10 48,-60 44,-96 Z" fill="#0c0e11"/>
<path d="M-56,70 L-56,-70 C-56,-104 -43,-121 -20,-128 L-8,-132 L8,-132 L20,-128 C43,-121 56,-104 56,-70 L56,70 Z" fill="#0b0d10"/>
<path d="M-9,-131 L0,-66 L9,-131 Z" fill="#b4b9be"/>
<path d="M-5,-127 L5,-127 L2.6,-104 L0,-96 L-2.6,-104 Z" fill="#1a1e23"/>
<circle cx="0" cy="-110" r="1.6" fill="#c4aa72"/>
<path d="M-9,-131 L-24,-66 L-5,-32" fill="none" stroke="#30363d" stroke-width="2"/>
<path d="M9,-131 L24,-66 L5,-32" fill="none" stroke="#30363d" stroke-width="2"/>
<path d="M-56,-72 C-56,-104 -43,-121 -20,-128" fill="none" stroke="#d0d4d8" stroke-opacity=".5" stroke-width="1.4"/>
<path d="M56,-72 C56,-104 43,-121 20,-128" fill="none" stroke="#d0d4d8" stroke-opacity=".6" stroke-width="1.4"/>
<path d="M-54,40 C-46,10 -30,-22 -11,-44 L-4,-36 C-20,-16 -34,14 -38,40 Z" fill="#0e1013"/>
<path d="M54,40 C46,10 30,-22 11,-44 L4,-36 C20,-16 34,14 38,40 Z" fill="#0e1013"/>
<path d="M54,40 C46,10 30,-22 11,-44" fill="none" stroke="#d0d4d8" stroke-opacity=".35" stroke-width="1"/>
<path d="M-12,-45 L-4,-36" stroke="#b4b9be" stroke-opacity=".8" stroke-width="2.2"/>
<path d="M12,-45 L4,-36" stroke="#b4b9be" stroke-opacity=".8" stroke-width="2.2"/>
<path d="M-9,-42 C-7,-54 -3,-66 0,-74 C3,-66 7,-54 9,-42 C5,-37 -5,-37 -9,-42 Z" fill="#2c3137"/>
<path d="M0,-74 L0,-40" stroke="#14171b" stroke-width="1"/>
<path d="M0,-74 C3,-66 7,-54 9,-42" fill="none" stroke="#d0d4d8" stroke-opacity=".5" stroke-width="1"/>
<path d="M-20,-128 L-13,-147 L-6,-131 Z" fill="#0b0d10" stroke="#30363d"/>
<path d="M20,-128 L13,-147 L6,-131 Z" fill="#0b0d10" stroke="#30363d"/>
<path d="M-7,-152 L7,-152 L8,-130 L-8,-130 Z" fill="#111417"/>
<path d="M-14,-170 C-14,-182 -8,-188 0,-188 C9,-188 15,-181 15,-169 C15,-158 11,-149 3,-146 C0,-145 -3,-145 -6,-147 C-12,-151 -14,-160 -14,-170 Z" fill="url(#f)"/>
<path d="M-16,-166 C-18,-182 -10,-194 1,-195 C13,-196 20,-186 18,-170 L16,-164 C15,-175 10,-182 2,-183 C-6,-183 -12,-178 -14,-168 Z" fill="#07080a"/>
<path d="M-1,-195 C9,-196 17,-190 18,-178" fill="none" stroke="#d0d4d8" stroke-opacity=".38" stroke-width="1"/>
<path d="M15,-171 C16,-160 12,-151 4,-146" fill="none" stroke="#d0d4d8" stroke-opacity=".6" stroke-width="1"/>
</svg>`;

/* ==========================================================================
   Build the hall
   ========================================================================== */
performance.mark("hall:start");
const canvasEl = $("#gl");
let renderer = null;
try {
  renderer = new THREE.WebGLRenderer({ canvas: canvasEl, antialias: Q.aa, powerPreference: "high-performance" });
} catch (e) {
  console.warn("WebGL unavailable; showing the page without the 3D hall.");
  document.body.classList.add("no-gl");
}

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(42, 1, 0.05, 140);
const fogColor = FOG_START.clone();
scene.fog = new THREE.FogExp2(fogColor, 0.03);
scene.background = fogColor;

const mist = [];          // every fog sprite, with its animation data
const bank = new Set();   // the deep fog behind the seat (wraps around the camera later)
let dust = null;
let hallReady = Promise.resolve();   // resolves once your portrait is in the scene
let pixelRatio = Math.min(window.devicePixelRatio || 1, Q.maxRatio);

if (renderer) {
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.setPixelRatio(pixelRatio);
  const aniso = renderer.capabilities.getMaxAnisotropy();

  // light
  scene.add(new THREE.AmbientLight(0x9aa3ad, 0.32));
  scene.add(new THREE.HemisphereLight(0xaeb6bf, 0x08090b, 0.45));
  const key = new THREE.DirectionalLight(0xc9d1d9, 0.85);
  key.position.set(3, 10, 6); key.target.position.set(0, 0, -12);
  scene.add(key, key.target);
  const spot = new THREE.SpotLight(0xe6e9ec, 16, 0, 0.42, 0.75, 0);
  spot.position.set(0, 9.5, HEAD_Z + 1.8); spot.target.position.set(0, 1, HEAD_Z);
  scene.add(spot, spot.target);
  [-4, -11, -18].forEach((z) => {
    const p = new THREE.PointLight(0xaab3bc, 1.1, 9, 0);
    p.position.set(0, 3.4, z); scene.add(p);
  });
  const rim = new THREE.PointLight(0xd5dbe0, 2.4, 7, 0);
  rim.position.set(0, 2.6, HEAD_Z - 1.4); scene.add(rim);

  // floor
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(40, 38),
    new THREE.MeshStandardMaterial({ map: floorTexture(aniso), roughness: 0.85, metalness: 0.1 })
  );
  floor.rotation.x = -Math.PI / 2; floor.position.set(0, 0, -12);
  scene.add(floor);

  // table
  const { map, bump } = tableTextures(aniso);
  const topMat = new THREE.MeshStandardMaterial({ map, bumpMap: bump, bumpScale: 3, roughness: 0.46, metalness: 0.5 });
  const edgeMat = new THREE.MeshStandardMaterial({ color: 0x2c2a26, roughness: 0.55, metalness: 0.5 });
  const top = new THREE.Mesh(new THREE.BoxGeometry(TABLE_W, 0.12, TABLE_LEN), [edgeMat, edgeMat, topMat, edgeMat, edgeMat, edgeMat]);
  top.position.set(0, TABLE_Y - 0.06, TABLE_NEAR - TABLE_LEN / 2);
  scene.add(top);
  const apron = new THREE.Mesh(new THREE.BoxGeometry(TABLE_W - 0.3, 0.32, TABLE_LEN - 0.4), edgeMat);
  apron.position.set(0, TABLE_Y - 0.28, top.position.z);
  scene.add(apron);
  for (let z = TABLE_NEAR - 0.6; z > TABLE_FAR; z -= 5.6) {
    [-1, 1].forEach((s) => {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.16, TABLE_Y - 0.12, 0.16), edgeMat);
      leg.position.set(s * (TABLE_W / 2 - 0.25), (TABLE_Y - 0.12) / 2, z);
      scene.add(leg);
    });
  }

  // chairs
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x2a2924, roughness: 0.6, metalness: 0.4 });
  function chair({ w, h, apex, seed, head }) {
    const g = new THREE.Group();
    const shape = new THREE.Shape();
    shape.moveTo(-w / 2, 0); shape.lineTo(-w / 2, h);
    shape.bezierCurveTo(-w / 2, h + apex * 0.5, -w * 0.12, h + apex * 0.6, 0, h + apex);
    shape.bezierCurveTo(w * 0.12, h + apex * 0.6, w / 2, h + apex * 0.5, w / 2, h);
    shape.lineTo(w / 2, 0); shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.08, bevelEnabled: true, bevelThickness: 0.014, bevelSize: 0.014, bevelSegments: 2, curveSegments: 24 });
    const tex = chairTexture(seed, head);
    tex.repeat.set(1 / w, 1 / (h + apex)); tex.offset.set(0.5, 0);
    const back = new THREE.Mesh(geo, [new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55, metalness: 0.38 }), frameMat]);
    const seatY = head ? 0.52 : 0.48;
    back.position.set(0, seatY, -0.36); back.rotation.x = -0.05;
    g.add(back);
    const sw = w * 0.95;
    const seat = new THREE.Mesh(new THREE.BoxGeometry(sw, 0.08, 0.64), frameMat);
    seat.position.y = seatY; g.add(seat);
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.06, seatY, 0.06), frameMat);
      leg.position.set(sx * (sw / 2 - 0.05), seatY / 2, sz * 0.27); g.add(leg);
    });
    const fin = new THREE.Mesh(new THREE.SphereGeometry(head ? 0.06 : 0.038, 16, 12), frameMat);
    fin.position.set(0, seatY + h + apex + 0.03, -0.34); g.add(fin);
    if (head) {
      [-1, 1].forEach((s) => {
        const arm = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.06, 0.6), frameMat);
        arm.position.set(s * (sw / 2 - 0.02), seatY + 0.3, -0.02); g.add(arm);
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.3, 0.06), frameMat);
        post.position.set(s * (sw / 2 - 0.02), seatY + 0.15, 0.24); g.add(post);
      });
    }
    return g;
  }
  let seed = 100;
  for (let z = TABLE_NEAR - 1.4; z > TABLE_FAR + 0.8; z -= 2.33) {
    [-1, 1].forEach((s) => {
      const c = chair({ w: 0.62, h: 1.85, apex: 0.36, seed: seed++ });
      c.position.set(s * (TABLE_W / 2 + 0.6), 0, z);
      c.rotation.y = s < 0 ? Math.PI / 2 : -Math.PI / 2;
      scene.add(c);
    });
  }
  const headChair = chair({ w: 1.15, h: 2.5, apex: 0.6, seed: 9, head: true });
  headChair.position.set(0, 0, HEAD_Z);
  scene.add(headChair);

  // you, seated at the head of the table: your portrait, or the drawn silhouette if it can't load
  const PORTRAIT = {
    src: "assets/you.webp", depthSrc: "assets/you-depth.png",
    w: 1.05, h: 1.05 * 755 / 880,
    depth: 0.24,          // how far (metres) the brightest part of the depth map comes forward
    segX: Math.round(150 * Q.seg), segY: Math.round(200 * Q.seg), // mesh resolution
  };
  function drawnFigure() {
    const figImg = new Image();
    figImg.onload = () => {
      const [c, x] = makeCanvas(400, 560);
      x.drawImage(figImg, 0, 0, 400, 560);
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      const fig = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 1.33), new THREE.MeshBasicMaterial({ map: tex, transparent: true, alphaTest: 0.02 }));
      fig.position.set(0, TABLE_Y + 70 * 0.00475, HEAD_Z + 0.02);
      scene.add(fig);
    };
    figImg.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(FIGURE_SVG);
  }
  // Your portrait as a 3D relief: a dense mesh pushed forward by the depth map, so it has
  // real volume, catches the hall's lights and shifts with parallax as the camera moves.
  const loadImg = (src) => new Promise((ok, fail) => { const im = new Image(); im.onload = () => ok(im); im.onerror = fail; im.src = src; });
  hallReady = Promise.all([loadImg(PORTRAIT.src), loadImg(PORTRAIT.depthSrc)]).then(([colorImg, depthImg]) => {
    const geo = new THREE.PlaneGeometry(PORTRAIT.w, PORTRAIT.h, PORTRAIT.segX, PORTRAIT.segY);
    const [dc, dx] = makeCanvas(depthImg.width, depthImg.height);
    dx.drawImage(depthImg, 0, 0);
    const dd = dx.getImageData(0, 0, dc.width, dc.height).data;
    const pos = geo.attributes.position, uv = geo.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      const px = Math.round(uv.getX(i) * (dc.width - 1));
      const py = Math.round((1 - uv.getY(i)) * (dc.height - 1));
      pos.setZ(i, (dd[(py * dc.width + px) * 4] / 255) * PORTRAIT.depth);
    }
    geo.computeVertexNormals();

    const tex = new THREE.Texture(colorImg);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = aniso;
    tex.needsUpdate = true;
    // matte (no specular sheen on the black suit); the photo's own light carries most of it,
    // the hall's lights add shape. The lower body fades softly into the chair's shadow.
    // unlit: your image shows exactly as it is, with no shading or shadow from the hall's lights
    const mat = new THREE.MeshBasicMaterial({
      map: tex, transparent: true, alphaTest: 0.01, fog: false, toneMapped: false,
    });
    const fig = new THREE.Mesh(geo, mat);
    // the bottom of the cut-out (your forearms) sinks just below the table top
    fig.position.set(0, TABLE_Y - 0.08 + PORTRAIT.h / 2, FIG_Z);
    scene.add(fig);
  }).catch(drawnFigure);

  // light falling on the seat
  const [sc, sx] = makeCanvas(128, 512);
  const across = sx.createLinearGradient(0, 0, 128, 0);
  across.addColorStop(0, "rgba(255,255,255,0)"); across.addColorStop(0.5, "rgba(255,255,255,1)"); across.addColorStop(1, "rgba(255,255,255,0)");
  sx.fillStyle = across; sx.fillRect(0, 0, 128, 512);
  sx.globalCompositeOperation = "destination-in";
  const down = sx.createLinearGradient(0, 0, 0, 512);
  down.addColorStop(0, "rgba(255,255,255,0)"); down.addColorStop(0.6, "rgba(255,255,255,0.6)"); down.addColorStop(1, "rgba(255,255,255,1)");
  sx.fillStyle = down; sx.fillRect(0, 0, 128, 512);
  const shaft = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(sc), color: 0xdfe3e7, transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false }));
  shaft.scale.set(3.4, 9.5, 1);
  shaft.position.set(0, 5.4, HEAD_Z + 0.4);
  scene.add(shaft);

  // pillars
  const pMat = new THREE.MeshStandardMaterial({ map: pillarTexture(), roughness: 0.8, metalness: 0.15 });
  const baseMat = new THREE.MeshStandardMaterial({ color: 0x1b1e22, roughness: 0.85 });
  for (let z = 4; z > WALL_Z + 1; z -= 4.25) {
    [-1, 1].forEach((s) => {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.5, 18, 28), pMat);
      col.position.set(s * 5.6, 9, z); scene.add(col);
      const base = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.55, 1.35), baseMat);
      base.position.set(s * 5.6, 0.27, z); scene.add(base);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.06, 8, 28), baseMat);
      ring.rotation.x = Math.PI / 2; ring.position.set(s * 5.6, 0.62, z); scene.add(ring);
    });
  }

  // the back wall, with a great arch opening onto the fog
  const wall = new THREE.Shape();
  wall.moveTo(-24, 0); wall.lineTo(24, 0); wall.lineTo(24, 26); wall.lineTo(-24, 26); wall.closePath();
  const hole = new THREE.Path();
  hole.moveTo(-2.8, 0); hole.lineTo(-2.8, 6.6); hole.absarc(0, 6.6, 2.8, Math.PI, 0, true); hole.lineTo(2.8, 0); hole.closePath();
  wall.holes.push(hole);
  const wallMesh = new THREE.Mesh(new THREE.ShapeGeometry(wall, 32), new THREE.MeshStandardMaterial({ color: 0x15181b, roughness: 0.95 }));
  wallMesh.position.z = WALL_Z; scene.add(wallMesh);
  const archTrim = new THREE.Mesh(new THREE.TorusGeometry(2.95, 0.12, 8, 48, Math.PI), baseMat);
  archTrim.position.set(0, 6.6, WALL_Z + 0.05); scene.add(archTrim);

  // the grey fog
  const clouds = [cloudTexture(1), cloudTexture(2), cloudTexture(3), cloudTexture(4)];
  const R = rng(42);
  function addMist(n, box, scale, opacity, color, isBank, flat = 0) {
    n = Math.max(6, Math.round(n * Q.mist));
    // fewer, slightly larger and denser sprites keep the same body of fog in lighter mode
    if (Q.mist < 1) { scale = scale.map((v) => v * 1.25); opacity = opacity.map((v) => Math.min(0.7, v * 1.3)); }
    for (let i = 0; i < n; i++) {
      const mat = new THREE.SpriteMaterial({ map: clouds[i % clouds.length], color, transparent: true, opacity: 0, depthWrite: false, fog: true });
      mat.rotation = flat ? (R() - 0.5) * 0.2 : R() * Math.PI * 2;
      const s = new THREE.Sprite(mat);
      const pos = new THREE.Vector3(lerp(box[0], box[1], R()), lerp(box[2], box[3], R()), lerp(box[4], box[5], R()));
      s.position.copy(pos);
      const sc = lerp(scale[0], scale[1], R());
      s.scale.set(sc * (1.2 + R() * 0.6), flat ? flat * (0.8 + R() * 0.4) : sc, 1);
      s.userData = { base: pos.clone(), op: lerp(opacity[0], opacity[1], R()), ph: R() * 6.28, sp: 0.04 + R() * 0.08, amp: 0.3 + R() * 0.9, rot: flat ? 0 : (R() - 0.5) * 0.0016 };
      scene.add(s); mist.push(s);
      if (isBank) bank.add(s);
    }
  }
  addMist(110, [-9, 9, 0.22, 0.32, 7, WALL_Z + 0.5], [3.5, 7.5], [0.26, 0.42], 0xa6adb4, false, 0.85); // floor mist
  addMist(30, [-1.3, 1.3, 1.12, 1.4, -1, TABLE_FAR + 0.5], [1.6, 3.2], [0.1, 0.2], 0xb3b9bf, false, 0.5); // wisps over the table
  addMist(46, [-10, 10, 4.2, 9, 6, WALL_Z + 1], [6, 11], [0.07, 0.15], 0x9ba2aa, false, 2.4);        // high haze
  addMist(120, [-13, 13, -1, 10, WALL_Z - 0.5, WALL_Z - 40], [6, 14], [0.22, 0.42], 0xb3b9bf, true); // the fog beyond
  addMist(60, [-12, 12, -1, 9, WALL_Z - 1, WALL_Z - 40], [5, 11], [0.28, 0.5], 0x2f353c, true);    // darker drifts give it depth
  addMist(40, [-10, 10, 0, 8, WALL_Z - 1, WALL_Z - 40], [2.5, 5], [0.3, 0.55], 0xd6dade, true);   // bright tendrils

  const dPos = new Float32Array(Q.dust * 3), DR = rng(3);
  for (let i = 0; i < Q.dust; i++) {
    dPos[i * 3] = lerp(-7, 7, DR()); dPos[i * 3 + 1] = lerp(0, 7, DR()); dPos[i * 3 + 2] = lerp(6, WALL_Z - 20, DR());
  }
  const dGeo = new THREE.BufferGeometry();
  dGeo.setAttribute("position", new THREE.BufferAttribute(dPos, 3));
  const [dc, dx] = makeCanvas(32, 32);
  blob(dx, 16, 16, 16, "rgba(255,255,255,1)");
  dust = new THREE.Points(dGeo, new THREE.PointsMaterial({ map: new THREE.CanvasTexture(dc), color: 0xd5d9dc, size: 0.03, transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending }));
  scene.add(dust);
}
performance.mark("hall:built");

/* ==========================================================================
   Camera path: down the table → the seat → over it, through the arch, into fog
   ========================================================================== */
const KEYS = [
  { t: 0.0, p: [0, 2.35, 6.2], l: [0, 1.05, -25] },
  { t: 0.4, p: [0, 1.78, -20.4], l: [0, 1.3, FIG_Z] },
  { t: 0.47, p: [0, 1.46, -21.95], l: [0, 1.31, FIG_Z] },
  { t: 0.6, p: [0, 1.43, -22.2], l: [0, 1.32, FIG_Z] },
  { t: 0.72, p: [0, 4.5, -24.0], l: [0, 3.6, -34] },
  { t: 0.88, p: [0, 3.6, -31.5], l: [0, 3.3, -46] },
  { t: 1.0, p: [0, 3.4, -36], l: [0, 3.3, -52] },
];
const curveP = new THREE.CatmullRomCurve3(KEYS.map((k) => new THREE.Vector3(...k.p)), false, "centripetal");
const curveL = new THREE.CatmullRomCurve3(KEYS.map((k) => new THREE.Vector3(...k.l)), false, "centripetal");
function pathParam(h) {
  for (let i = 0; i < KEYS.length - 1; i++) {
    if (h <= KEYS[i + 1].t) {
      const u = smooth(range(h, KEYS[i].t, KEYS[i + 1].t));
      return (i + u) / (KEYS.length - 1);
    }
  }
  return 1;
}
const camPos = new THREE.Vector3(), camLook = new THREE.Vector3();
const mouse = { x: 0, y: 0, tx: 0, ty: 0 };

function resize() {
  if (!renderer) return;
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.fov = camera.aspect < 0.8 ? 66 : camera.aspect < 1.2 ? 54 : 42;
  camera.updateProjectionMatrix();
}
window.addEventListener("resize", resize);
resize();

/* ==========================================================================
   Page structure: tracks, overlays, the work apparitions
   ========================================================================== */
const heroTrack = $(".hero-track");
const workTrack = $(".work-track");
const intro = $("#intro"), seatL = $("#seatLeft"), seatR = $("#seatRight"), fogLine = $("#fogLine");
const approachSecs = [...document.querySelectorAll(".approach")].map((el) => ({ el, wrap: el.querySelector(".wrap") }));
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
// moments worth stopping on (hero progress): the opening title, your seat, the line in the fog
const HERO_SNAPS = [0, 0.53, 0.895];
const PROJECT_HOLD = 0.53;
const veil = $("#veil"), nav = $("#nav"), bar = $("#progress");
const projects = window.PROJECTS || [];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

workTrack.style.setProperty("--n", Math.max(projects.length, 1));
$("#apparitions").innerHTML = projects.map((p, i) => `
  <article class="apparition" aria-label="${esc(p.title)}">
    <div class="ap-inner">
      ${p.cover ? `<figure class="ap-shot" style="margin:0"><img src="${esc(p.cover)}" alt="${esc(p.title)} screenshot"></figure>` : ""}
      <div class="ap-copy">
        <p class="ap-index">No. ${String(i + 1).padStart(2, "0")} &nbsp;·&nbsp; ${esc(p.type)} &nbsp;·&nbsp; ${esc(p.year)}</p>
        <h3 class="ap-title">${esc(p.title)}</h3>
        ${p.tagline ? `<p class="ap-tagline">${esc(p.tagline)}</p>` : ""}
        <p class="ap-summary">${esc(p.summary)}</p>
        <dl class="ap-facts">${(p.facts || []).map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>
        <div class="btn-row">${(p.links || []).map((l, j) => `<a class="btn ${j ? "btn-ghost" : "btn-solid"}" href="${esc(l.href)}" target="_blank" rel="noopener">${esc(l.label)} ↗</a>`).join("")}</div>
      </div>
    </div>
  </article>`).join("");
const apparitions = [...document.querySelectorAll(".apparition")];

function trackProgress(el) {
  const r = el.getBoundingClientRect();
  const span = r.height - window.innerHeight;
  return span > 0 ? clamp(-r.top / span) : r.top < 0 ? 1 : 0;
}

function setLayer(el, o, tx, ty, blur, scale = 1) {
  el.style.opacity = o.toFixed(3);
  el.style.visibility = o < 0.005 ? "hidden" : "visible";
  el.style.filter = blur > 0.2 ? `blur(${blur.toFixed(1)}px)` : "none";
  el.style.transform = `translate(${tx}, ${ty}) scale(${scale.toFixed(4)})`;
}

/* ==========================================================================
   The frame loop
   ========================================================================== */
const clock = new THREE.Clock();
let curtainUp = true;
let frames = 0, slow = 0;

function frame() {
  const dt = Math.min(clock.getDelta(), 0.05), t = clock.elapsedTime;
  const h = reduced ? 0.5 : trackProgress(heroTrack);
  const w = reduced ? 0.5 : trackProgress(workTrack);
  const heroEnd = heroTrack.offsetTop + heroTrack.offsetHeight - window.innerHeight;
  const beyond = Math.max(0, window.scrollY - heroEnd);
  const mobile = window.innerWidth <= 760;

  /* ---- overlays ---- */
  const io = 1 - range(h, 0.015, 0.08);
  setLayer(intro, io, "0px", `${((1 - io) * -40).toFixed(1)}px`, (1 - io) * 8);

  const so = Math.min(range(h, 0.45, 0.49), 1 - range(h, 0.58, 0.62));
  const leaving = h > 0.55;
  [seatL, seatR].forEach((n, i) => {
    const dx = mobile ? 0 : (1 - so) * (leaving ? 0 : i ? 40 : -40);
    const dy = (1 - so) * (leaving ? -30 : 20);
    if (mobile) setLayer(n, so, "0px", `${dy.toFixed(1)}px`, (1 - so) * 10);
    else setLayer(n, so, `${dx.toFixed(1)}px`, `calc(-50% + ${dy.toFixed(1)}px)`, (1 - so) * 10);
    n.classList.toggle("is-live", so > 0.5);
  });

  const fo = Math.min(range(h, 0.8, 0.86), 1 - range(h, 0.93, 0.985));
  setLayer(fogLine, fo, "0px", `calc(-50% + ${((1 - fo) * 20).toFixed(1)}px)`, (1 - fo) * 18, 0.96 + fo * 0.04);

  // each project starts far off in the fog, grows as you approach it, holds, then slides past you
  let part = 0;
  const n = Math.max(apparitions.length, 1);
  apparitions.forEach((el, i) => {
    const local = reduced ? PROJECT_HOLD : clamp(w * n - i);
    const e = easeInOut(range(local, 0.03, 0.4));
    const l = easeInOut(range(local, 0.68, 0.97));
    const o = Math.min(1, e * 1.3) * (1 - l);
    const scale = lerp(0.28, 1, e) + l * 0.16;
    setLayer(el, o, `${(-l * 60).toFixed(2)}vw`, `${((1 - e) * -5).toFixed(2)}vh`, (1 - e) * 16 + l * 14, scale);
    el.classList.toggle("is-live", o > 0.6);
    part = Math.max(part, o);
  });

  // services and contact also start small and distant, then come up to full size as they arrive
  const vh = window.innerHeight;
  for (const { el, wrap } of approachSecs) {
    if (reduced) break;
    const r = el.getBoundingClientRect();
    if (r.top > vh * 1.2 || r.bottom < -vh) continue;
    const p = clamp((vh - r.top) / (vh * 0.85));
    const e = easeInOut(p);
    wrap.style.opacity = Math.min(1, p * 1.5).toFixed(3);
    wrap.style.transform = `scale(${lerp(0.5, 1, e).toFixed(4)})`;
    wrap.style.filter = e < 0.98 ? `blur(${((1 - e) * 12).toFixed(1)}px)` : "none";
  }

  const veilO = Math.max(range(h, 0.86, 1) * 0.3, part * 0.42, beyond > 0 ? 0.3 : 0);
  veil.style.opacity = veilO.toFixed(3);

  /* ---- the camera and the fog ---- */
  // behind the loading card: draw one frame to warm up the GPU, then wait until the card lifts
  if (renderer && (frames === 0 || !curtainUp)) {
    mouse.x = lerp(mouse.x, mouse.tx, 0.04); mouse.y = lerp(mouse.y, mouse.ty, 0.04);
    const u = pathParam(h);
    curveP.getPoint(u, camPos); curveL.getPoint(u, camLook);
    if (beyond > 0) {
      const drift = beyond / 260;
      camPos.z -= drift; camLook.z -= drift;
    }
    const sway = Math.sin(t * 0.25) * 0.04;
    camera.position.set(camPos.x + mouse.x * 0.35 + sway, camPos.y - mouse.y * 0.15, camPos.z);
    camLook.x += mouse.x * 0.15;
    camera.lookAt(camLook);

    const deep = smooth(range(h, 0.6, 1));
    fogColor.copy(FOG_START).lerp(FOG_DEEP, deep);
    scene.fog.density = lerp(0.03, 0.062, deep);

    // fog: drift, slow turn, fade near the lens, part around a project
    const cz = camera.position.z;
    for (const s of mist) {
      const d = s.userData;
      if (cz < WALL_Z + 2 && bank.has(s)) {
        const rel = d.base.z - cz;
        if (rel > 2.5) d.base.z -= 40; else if (rel < -37.5) d.base.z += 40;
      }
      let x = d.base.x + Math.sin(t * d.sp + d.ph) * d.amp;
      const relZ = d.base.z - cz;
      if (part > 0 && relZ < -1 && relZ > -16) x += Math.sign(d.base.x || 1) * part * 3.2;
      s.position.set(x, d.base.y + Math.sin(t * d.sp * 0.7 + d.ph * 2) * 0.12, d.base.z);
      s.material.rotation += d.rot;
      const dist = s.position.distanceTo(camera.position);
      s.material.opacity = d.op * clamp((dist - 0.6) / 2.6) * (0.85 + 0.15 * Math.sin(t * 0.3 + d.ph));
    }
    if (dust) { dust.rotation.y = Math.sin(t * 0.03) * 0.02; dust.position.y = Math.sin(t * 0.1) * 0.15; dust.position.z = Math.min(0, cz + 6); }

    renderer.render(scene, camera);
    if (frames === 0) performance.mark("hall:first-frame");

    // keep it smooth on slower machines
    if (!curtainUp) { frames++; if (dt > 0.028) slow++; } else if (frames === 0) frames = 1;
    if (frames === 90 && slow > 45 && pixelRatio > 1) { pixelRatio = 1; renderer.setPixelRatio(1); resize(); }
    if (frames === 90) slow = 0;
    if (frames === 200 && slow > 60) {        // still struggling: thin the fog and drop resolution a little more
      mist.forEach((s, i) => { if (i % 2) { s.visible = false; } else { s.userData.op = Math.min(0.75, s.userData.op * 1.5); } });
      for (let i = mist.length - 1; i >= 0; i--) if (!mist[i].visible) { scene.remove(mist[i]); bank.delete(mist[i]); mist.splice(i, 1); }
      pixelRatio = Math.min(pixelRatio, 0.85); renderer.setPixelRatio(pixelRatio); resize();
    }
  }

  /* ---- chrome ---- */
  const total = document.documentElement.scrollHeight - window.innerHeight;
  bar.style.transform = `scaleX(${total > 0 ? (window.scrollY / total).toFixed(4) : 0})`;
  nav.classList.toggle("is-solid", h > 0.62);
}

window.addEventListener("pointermove", (e) => {
  if (e.pointerType !== "mouse") return;
  mouse.tx = (e.clientX / window.innerWidth - 0.5) * 2;
  mouse.ty = (e.clientY / window.innerHeight - 0.5) * 2;
}, { passive: true });

/* ==========================================================================
   Smooth scrolling + loop
   ========================================================================== */
let lenis = null;
if (!reduced && window.Lenis) lenis = new window.Lenis({ lerp: 0.07, wheelMultiplier: 0.85, virtualScroll: (e) => magnet(e) });
function loop(time) {
  lenis && lenis.raf(time);
  frame();
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

/* ==========================================================================
   Points of interest: scroll slowly and the page catches each one and holds
   it for a while; scroll fast and it flies straight past.
   ========================================================================== */
const pageTop = (el) => el.getBoundingClientRect().top + window.scrollY;
function sectionSnapY(el) {
  const pad = parseFloat(getComputedStyle(el).paddingTop) || 0;
  return pageTop(el) + pad - window.innerHeight * 0.12;
}
function projectSnapY(i) {
  const span = workTrack.offsetHeight - window.innerHeight;
  return workTrack.offsetTop + span * ((i + PROJECT_HOLD) / Math.max(apparitions.length, 1));
}
function snapPoints() {
  const span = heroTrack.offsetHeight - window.innerHeight;
  const pts = HERO_SNAPS.map((f) => heroTrack.offsetTop + span * f);
  apparitions.forEach((_, i) => pts.push(projectSnapY(i)));
  approachSecs.forEach(({ el }) => pts.push(sectionSnapY(el)));
  return pts;
}
const noSnap = new URLSearchParams(location.search).has("nosnap");   // for checking in-between frames
const FAST = 1.5;      // wheel speed (px per ms over the last moment) above which points are ignored
const ESCAPE = 0.75;   // how hard you have to keep scrolling to leave a point, in screen heights
let held = null;       // the point you're resting on: { y, pressure, last }
let released = null;   // the point you just left, so it doesn't pull you back
let snapping = false, snapGuard = 0, snapTimer = 0;
const wheelLog = [];

function wheelSpeed(now) {
  while (wheelLog.length && now - wheelLog[0].t > 220) wheelLog.shift();
  let sum = 0;
  for (const w of wheelLog) sum += Math.abs(w.d);
  return sum / 220;
}
function glideTo(y, duration) {
  held = null;
  snapping = true;
  clearTimeout(snapGuard);
  snapGuard = setTimeout(() => { snapping = false; }, duration * 1000 + 250);
  lenis.scrollTo(y, { duration, easing: easeInOut, onComplete: () => { snapping = false; } });
}
function catchAt(y, now) {
  held = { y, pressure: 0, last: now };
  released = null;
  const dist = Math.abs(y - window.scrollY) / window.innerHeight;
  lenis.scrollTo(y, { duration: clamp(0.55 + dist * 0.8, 0.55, 1.3), easing: easeInOut });
}

// runs for every wheel event before Lenis moves the page
function magnet(e) {
  const ev = e.event;
  if (noSnap || reduced || !ev.type.includes("wheel") || ev.ctrlKey || e.deltaY === 0) return true;
  const now = performance.now(), d = e.deltaY, vh = window.innerHeight;
  wheelLog.push({ t: now, d });
  const fast = wheelSpeed(now) > FAST;
  if (released && Math.abs(lenis.targetScroll - released.y) > vh * 0.5) released = null;

  if (held) {
    if (Math.abs(lenis.targetScroll - held.y) > vh * 0.1) held = null;     // moved some other way
    else if (fast) { released = { y: held.y }; held = null; return true; }  // a fast flick breaks free
    else {
      if (now - held.last > 650) held.pressure = 0;                         // a pause resets the push
      if (Math.sign(d) !== Math.sign(held.pressure)) held.pressure = 0;
      held.last = now;
      held.pressure += d;
      if (Math.abs(held.pressure) > vh * ESCAPE) { released = { y: held.y }; held = null; return true; }
      // still resting: give a little, like pressing against something, without leaving
      ev.preventDefault();
      const give = clamp(held.pressure * 0.05, -vh * 0.03, vh * 0.03);
      lenis.scrollTo(held.y + give, { lerp: 0.1 });
      return false;
    }
  }
  if (fast || snapping) return true;

  // a slow scroll that would carry you over a point stops on it instead
  const from = lenis.targetScroll, to = from + d, dir = Math.sign(d);
  let hit = null;
  for (const p of snapPoints()) {
    if (released && Math.abs(p - released.y) < 2) continue;
    if ((p - from) * dir > 0.5 && (to - p) * dir >= 0 && (hit === null || Math.abs(p - from) < Math.abs(hit - from))) hit = p;
  }
  if (hit === null) return true;
  ev.preventDefault();
  catchAt(hit, now);
  return false;
}

// when you stop: spring back onto the point you're holding, or settle onto one you stopped just short of
function settle() {
  if (!lenis || snapping || noSnap) return;
  if (lenis.isScrolling) { snapTimer = setTimeout(settle, 220); return; }   // still gliding (or a slow frame): wait
  if (document.activeElement && document.activeElement.closest("form")) return;
  const y = window.scrollY, vh = window.innerHeight;
  if (held) {
    if (Math.abs(y - held.y) > 2 && Math.abs(y - held.y) < vh * 0.1) lenis.scrollTo(held.y, { duration: 0.6, easing: easeInOut });
    return;
  }
  if (y >= document.documentElement.scrollHeight - vh - 4) return;
  let best = null, bd = Infinity;
  for (const p of snapPoints()) {
    if (released && Math.abs(p - released.y) < 2) continue;
    const dd = Math.abs(p - y);
    if (dd < bd) { bd = dd; best = p; }
  }
  if (best === null || bd < 3 || bd > vh * 0.35) return;
  catchAt(best, performance.now());
}
if (lenis) {
  lenis.on("scroll", () => {
    clearTimeout(snapTimer);
    if (!snapping) snapTimer = setTimeout(settle, 220);
  });
}

function targetFor(id) {
  if (id === "#top") return 0;
  if (id === "#work") return projectSnapY(0);
  const el = document.querySelector(id);
  if (!el) return null;
  return el.classList.contains("approach") ? sectionSnapY(el) : pageTop(el);
}
document.querySelectorAll('a[href^="#"]').forEach((a) => {
  a.addEventListener("click", (e) => {
    const y = targetFor(a.getAttribute("href"));
    if (y === null) return;
    e.preventDefault();
    if (lenis) glideTo(y, 2.2);
    else window.scrollTo({ top: y });
  });
});

/* ==========================================================================
   Reveal on scroll: content condenses out of the fog
   ========================================================================== */
const revealer = new IntersectionObserver((entries) => {
  entries.forEach((en) => {
    if (en.isIntersecting) { en.target.classList.add("is-in"); revealer.unobserve(en.target); }
  });
}, { rootMargin: "0px 0px -12% 0px", threshold: 0.12 });
document.querySelectorAll("[data-reveal]").forEach((n) => {
  const sibs = [...n.parentElement.children].filter((c) => c.hasAttribute("data-reveal"));
  n.style.setProperty("--d", `${Math.min(sibs.indexOf(n), 4) * 0.12}s`);
  revealer.observe(n);
});

/* ==========================================================================
   Contact form — posts to Formspree if configured, otherwise opens email
   ========================================================================== */
const FORM_ENDPOINT = ""; // e.g. "https://formspree.io/f/xxxxxxx"
const EMAIL = "luminex.pandey@gmail.com";
const form = $("#contactForm");
const status = $("#formStatus");
function check(field) {
  const input = field.querySelector("input, textarea");
  if (!input || !input.required) return true;
  const v = input.value.trim();
  let msg = "";
  if (!v) msg = "This one's needed.";
  else if (input.type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) msg = "That email doesn't look right.";
  field.classList.toggle("has-error", !!msg);
  field.querySelector(".err").textContent = msg;
  return !msg;
}
form.querySelectorAll(".field").forEach((f) => {
  const input = f.querySelector("input, textarea");
  input && input.addEventListener("input", () => f.classList.contains("has-error") && check(f));
});
form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const ok = [...form.querySelectorAll(".field")].map(check).every(Boolean);
  if (!ok) { status.textContent = ""; return; }
  const data = Object.fromEntries(new FormData(form));
  if (!FORM_ENDPOINT) {
    const body = `${data.message}\n\n— ${data.name} (${data.email})\nNeed: ${data.type}\nSize: ${data.budget || "to discuss"}`;
    window.location.href = `mailto:${EMAIL}?subject=${encodeURIComponent("Project enquiry — " + data.name)}&body=${encodeURIComponent(body)}`;
    status.textContent = "Your email app should open with the message ready to send.";
    return;
  }
  status.textContent = "Sending…";
  try {
    const res = await fetch(FORM_ENDPOINT, { method: "POST", headers: { Accept: "application/json" }, body: new FormData(form) });
    if (!res.ok) throw new Error();
    form.reset();
    status.textContent = "Thank you. I'll be in touch within two working days.";
  } catch {
    status.textContent = `That didn't send. Email me directly at ${EMAIL}.`;
  }
});

/* ---------- go ---------- */
if (reduced) intro.style.display = "none";
const shownAt = performance.now();
let started = false;
function start() {
  if (started) return;
  started = true;
  curtainUp = false;
  performance.mark("hall:ready");
  document.body.classList.add("is-ready");                       // the line completes…
  const wait = Math.max(0, 900 - (performance.now() - shownAt));
  setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.add("is-loaded"))), wait + 450);
}
if (document.fonts) document.fonts.ready.then(() => performance.mark("hall:fonts"));
hallReady.then(() => performance.mark("hall:portrait"), () => {});
Promise.all([document.fonts ? document.fonts.ready : null, hallReady.catch(() => {})]).then(start);
setTimeout(start, 8000);                                            // never hold the page hostage
