// Writes src-tauri/icons/{tray-icon.png,32x32.png,128x128.png,icon.ico}.
// Pure Node: draws the pet's actual head into RGBA (same geometry constants as
// src/engine.ts at its awake-alert pose), encodes PNG by hand (zlib for IDAT,
// zlib.crc32 for chunk CRCs) and wraps one 256px PNG in an ICO container.
import { deflateSync, crc32 } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const outDir = join(dirname(fileURLToPath(import.meta.url)), "..", "src-tauri", "icons");
mkdirSync(outDir, { recursive: true });

const FUR = [0x14, 0x13, 0x14];
const EYE = [0xd4, 0xf0, 0x44];
const PUPIL = [0x0e, 0x0e, 0x10];
const WHISKER = [205, 208, 214]; // rgba(205,208,214,0.54) over fur / over nothing
const WHITE = [255, 255, 255];

// --- head silhouette, verbatim from engine.ts traceBodyPath at rest (lean/hunch/headAngle 0) ---
const CAT = { cx: 196, topY: 82, height: 226 };
const SH = { headWidth: 0.89, jawSquareness: 0.81, bodyChubbiness: 1.03, neckWidth: 0.96, crownLift: 0, headT: 0.245 };
const SLICES = [
  [0.12, 49], [0.21, 56], [0.3, 60], [0.38, 52], [0.47, 54], [0.57, 62],
  [0.68, 70], [0.79, 73], [0.9, 69], [0.97, 58], [1.0, 46]
];
const BANDS = [0.12, 0.14, 0.24, 0.33, 0.4, 0.45, 1.01];

const spineY = (t) => CAT.topY + t * CAT.height;
const headY = spineY(SH.headT);

function contourMult(t) {
  if (t <= BANDS[3]) return SH.headWidth * (1 + SH.jawSquareness * (t <= BANDS[1] ? 0.08 : t <= BANDS[2] ? 0.1 : 0.11));
  if (t <= BANDS[4]) return (SH.headWidth * 0.48 + SH.bodyChubbiness * 0.52) * (1 + SH.jawSquareness * 0.08) * SH.neckWidth;
  return SH.bodyChubbiness;
}

// The icon keeps only the head: crown closure + slices down to the neck seam
// (t=0.38) and straight across, matching where the pet's crop cuts off.
const inset = 14 * (1 - SH.jawSquareness * 0.35);
const lift = 6 * (1 - SH.jawSquareness * 0.3);
const arch = -2 + SH.jawSquareness * 1.4;
const apexY = spineY(0.11) - headY - SH.crownLift - SH.jawSquareness * 1.5;

const HEAD_RING = (() => {
  const hwAt = (t) => SLICES.find((s) => s[0] === t)[1] * contourMult(t);
  const local = (t) => ({ hw: hwAt(t), y: spineY(t) - headY });
  const l0 = local(0.12), r = local(0.21), r3 = local(0.3), r4 = local(0.38);
  // ring order mirrors traceBodyPath: crown-left, apex, crown-right, right slices
  // down to the seam, then left slices back up. Head-local coords (origin = head centre).
  return [
    { x: -l0.hw + inset, y: l0.y - lift },
    { x: 0, y: apexY + arch },
    { x: l0.hw - inset, y: l0.y - lift },
    { x: r.hw, y: r.y },
    { x: r3.hw, y: r3.y },
    { x: r4.hw, y: r4.y },
    { x: -r4.hw, y: r4.y },
    { x: -r3.hw, y: r3.y },
    { x: -r.hw, y: r.y }
  ];
})();

// boxy endpoint fractions carried over from the full-ring indices these points
// occupy in traceBodyPath (k = i-2 right / 23-i left, boxy zone k in {1,2}).
const boxy = 0.5 + SH.jawSquareness * 0.36;
const RING_F = [0.5, 0.5, 0.5, boxy, boxy, 0.5, 1 - boxy, 1 - boxy, 0.5];

// Midpoint-quadratic smoothing, same scheme as traceBodyPath: the path runs
// midpoint -> quad(control=ring[i], end=lerp(ring[i], next, f)) -> ...
const HEAD_POLY = (() => {
  const ring = HEAD_RING;
  const n = ring.length;
  const lerp = (a, b, f) => ({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f });
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const pts = [];
  let prev = mid(ring[n - 1], ring[0]);
  pts.push(prev);
  for (let i = 0; i < n; i++) {
    const next = ring[(i + 1) % n];
    const end = lerp(ring[i], next, RING_F[i]);
    for (let s = 1; s <= 14; s++) {
      const t = s / 14;
      pts.push({
        x: prev.x * (1 - t) * (1 - t) + 2 * (1 - t) * t * ring[i].x + end.x * t * t,
        y: prev.y * (1 - t) * (1 - t) + 2 * (1 - t) * t * ring[i].y + end.y * t * t
      });
    }
    prev = end;
  }
  return pts.flat();
})();

// --- ears, verbatim from engine.ts drawEars + resolveEar at the alert pose
// (DEFAULT_EAR + 警觉竖耳 delta, the pose the reference crop was taken in) ---
const EAR = {
  height: 56 - 10.5, width: 61.5 - 23, lean: 0.345 - 0.07, pivotY: -5 - 1.5,
  round: 15.5 - 10, bowUpper: 1 - 0.49, bowLower: 1 - 0.44, bowPos: 0.22 + 0.19,
  perkLean: 0, foldShort: 0.11, drop: 8.5 - 4, spread: 10,
  rootCx: 29, rootOutY: 4 - 14, rootInY: -22 - 3.5, rootInRatio: 0.55 + 0.14
};

function earArc(a, b, k, ratio, bow, centroid) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  let nx = -dy, ny = dx;
  if (((a.x + b.x) / 2 - centroid.x) * nx + ((a.y + b.y) / 2 - centroid.y) * ny < 0) {
    nx = -nx;
    ny = -ny;
  }
  const s = ((ratio * len * bow) / 0.75) / Math.hypot(nx, ny);
  const at = (f) => ({ x: a.x + dx * f + nx * s, y: a.y + dy * f + ny * s });
  return { c1: at(k), c2: at(k + 0.375) };
}

function cutCubic(a, c1, c2, b, t) {
  const lp = (p, q) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
  const q0 = lp(a, c1), q1 = lp(c1, c2), q2 = lp(c2, b);
  const r0 = lp(q0, q1), r1 = lp(q1, q2);
  const end = lp(r0, r1);
  return { end, c1: q0, c2: r0, tan: { x: end.x - r0.x, y: end.y - r0.y } };
}

function lineIsect(p, d, q, e) {
  const cr = d.x * e.y - d.y * e.x;
  if (Math.abs(cr) < 1e-6) return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
  const t = ((q.x - p.x) * e.y - (q.y - p.y) * e.x) / cr;
  return { x: p.x + d.x * t, y: p.y + d.y * t };
}

function cubicPts(a, c1, c2, b, n) {
  const pts = [];
  for (let s = 1; s <= n; s++) {
    const t = s / n;
    const u = 1 - t;
    pts.push({
      x: u * u * u * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * b.x,
      y: u * u * u * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * b.y
    });
  }
  return pts;
}

function quadPts(a, c, b, n) {
  const pts = [];
  for (let s = 1; s <= n; s++) {
    const t = s / n;
    const u = 1 - t;
    pts.push({
      x: u * u * a.x + 2 * u * t * c.x + t * t * b.x,
      y: u * u * a.y + 2 * u * t * c.y + t * t * b.y
    });
  }
  return pts;
}

function earPoly(side) {
  const p = EAR;
  const half = p.width / 2;
  const len = p.height * (1 - p.foldShort);
  const lean = p.lean;
  const cos = Math.cos(lean), sin = Math.sin(lean);
  const mountX = side * p.rootCx;
  const place = (px, py) => ({ x: mountX + side * (px * cos - py * sin), y: p.pivotY + px * sin + py * cos });
  const out = place(half, p.rootOutY - p.pivotY);
  const inn = place(-half * p.rootInRatio, p.rootInY - p.pivotY);
  const tip = place(0, -len);
  const oLen = Math.hypot(out.x - tip.x, out.y - tip.y) || 1;
  const iLen = Math.hypot(inn.x - tip.x, inn.y - tip.y) || 1;
  const r = Math.max(0, Math.min(p.round, Math.min(oLen, iLen) * 0.5));
  const centroid = { x: (out.x + tip.x + inn.x) / 3, y: (out.y + tip.y + inn.y) / 3 };
  const oa = earArc(out, tip, p.bowPos, 0.164, p.bowUpper, centroid);
  const ia = earArc(inn, tip, p.bowPos, 0.116, p.bowLower, centroid);
  const oc = cutCubic(out, oa.c1, oa.c2, tip, 1 - r / oLen);
  const ic = cutCubic(inn, ia.c1, ia.c2, tip, 1 - r / iLen);
  const cap = lineIsect(oc.end, oc.tan, ic.end, ic.tan);
  return [
    ...cubicPts(out, oc.c1, oc.c2, oc.end, 18),
    ...quadPts(oc.end, cap, ic.end, 8),
    ...cubicPts(ic.end, ic.c2, ic.c1, inn, 18),
    inn, out
  ];
}

const EAR_POLYS = [earPoly(-1), earPoly(1)];

// --- face, verbatim from engine.ts drawFace at rest with a curious gaze ---
const EYES = { ex: 23, ey: -1, rx: 14.8, ry: 13.4, rot: 0.025, prx: 6.2, pry: 8.8 };
// curiosity 0.6 drives the two white sparkles (engine gates them at > 0.25)
const SPARKLE = 0.6;
const GLINTS = [
  { x: -3.6 - SPARKLE * 0.8, y: -4 - SPARKLE * 0.5, r: 2.5 + SPARKLE * 0.7, a: Math.min(0.92, SPARKLE * 0.95) },
  { x: 3.2, y: 3.2, r: 1.2 + SPARKLE * 0.4, a: Math.min(0.92, SPARKLE * 0.95) * 0.76 }
];
const WHISKERS = [-1, 1].flatMap((side) =>
  [0, 1, 2].map((i) => ({
    x1: side * 34, y1: 16 + i * 5,
    x2: side * (34 + 12), y2: 16 + i * 5 + 2 + i * 1.1
  }))
);

const insideEllipse = (x, y, cx, cy, rx, ry) => {
  const dx = (x - cx) / rx;
  const dy = (y - cy) / ry;
  return dx * dx + dy * dy <= 1;
};

// Even-odd test so the sampled beziers need not be convex.
function insideAny(x, y, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i, i++) {
    const a = pts[i], b = pts[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

const distSeg = (px, py, s) => {
  const dx = s.x2 - s.x1, dy = s.y2 - s.y1;
  const t = Math.max(0, Math.min(1, ((px - s.x1) * dx + (py - s.y1) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (s.x1 + t * dx), py - (s.y1 + t * dy));
};

const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

// Icon frame: head-local units -> square canvas. Content spans the ear tips to
// the neck seam; the head width (116.3 units) fills 88% of the canvas.
const BOUNDS = (() => {
  let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
  for (const p of [...HEAD_POLY, ...EAR_POLYS[0], ...EAR_POLYS[1]]) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
  }
  return { minX, maxX, minY, maxY };
})();

/** One pixel of the head, in real pet proportions: wide square-jaw dome, corner
 *  ears with bowed arcs, chartreuse eyes with oval pupils and sparkles, three
 *  whiskers per side (skipped below 128px where they are sub-pixel mush). */
function face(size, x, y) {
  const scale = (size * 0.88) / (BOUNDS.maxX - BOUNDS.minX);
  const cx = (BOUNDS.minX + BOUNDS.maxX) / 2;
  const cy = (BOUNDS.minY + BOUNDS.maxY) / 2;
  const lx = (x - size / 2) / scale + cx;
  const ly = (y - size / 2) / scale + cy;

  const inEar = EAR_POLYS.some((poly) => insideAny(lx, ly, poly));
  const inHead = insideAny(lx, ly, HEAD_POLY);
  if (!inEar && !inHead) {
    if (size >= 128) {
      for (const w of WHISKERS) {
        if (distSeg(lx, ly, w) <= 0.525) return [...WHISKER, 138];
      }
    }
    return [0, 0, 0, 0];
  }

  for (const side of [-1, 1]) {
    const ex = side * EYES.ex, ey = EYES.ey;
    const dx = lx - ex, dy = ly - ey;
    const c = Math.cos(side * EYES.rot), s = Math.sin(side * EYES.rot);
    const u = dx * c + dy * s, v = -dx * s + dy * c;
    if (u * u / (EYES.rx * EYES.rx) + v * v / (EYES.ry * EYES.ry) <= 1) {
      let col = EYE;
      if (insideEllipse(lx, ly, ex, ey, EYES.prx, EYES.pry)) col = PUPIL;
      for (const g of GLINTS) {
        if (insideEllipse(lx, ly, ex + g.x, ey + g.y, g.r, g.r)) col = mix(col, WHITE, g.a);
      }
      return [...col.map((v2) => Math.round(v2)), 255];
    }
  }

  if (size >= 128) {
    for (const w of WHISKERS) {
      if (distSeg(lx, ly, w) <= 0.525) return [...mix(FUR, WHISKER, 0.54).map((v2) => Math.round(v2)), 255];
    }
  }
  return [...FUR, 255];
}

/** Hard pixel edges turn into staircases at tray size, so every output pixel
 *  averages a 4x4 grid of samples. */
const SS = 4;

function render(size) {
  const px = new Uint8Array(size * size * 4);
  const n = SS * SS;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let rr = 0, gg = 0, bb = 0, aa = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const c = face(size, x + (sx + 0.5) / SS, y + (sy + 0.5) / SS);
          if (!c[3]) continue;
          rr += c[0] * c[3];
          gg += c[1] * c[3];
          bb += c[2] * c[3];
          aa += c[3];
        }
      }
      const i = (y * size + x) * 4;
      if (!aa) continue;
      // Straight (not premultiplied) alpha, so edges stay bright on any taskbar.
      px[i] = Math.round(rr / aa);
      px[i + 1] = Math.round(gg / aa);
      px[i + 2] = Math.round(bb / aa);
      px[i + 3] = Math.round(aa / n);
    }
  }
  return px;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([len, body, crc]);
}

function png(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const stride = size * 4;
  const raw = Buffer.alloc(size * (stride + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0; // no filter
    Buffer.from(rgba.buffer, y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0))
  ]);
}

function ico(pngBytes) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  const entry = Buffer.alloc(16);
  entry[0] = 0; // 256px is stored as 0
  entry[1] = 0;
  entry.writeUInt16LE(1, 4); // planes
  entry.writeUInt16LE(32, 6); // bpp
  entry.writeUInt32LE(pngBytes.length, 8);
  entry.writeUInt32LE(22, 12);
  return Buffer.concat([header, entry, pngBytes]);
}

const targets = [
  ["tray-icon.png", 32],
  ["32x32.png", 32],
  ["128x128.png", 128],
  ["icon.png", 256]
];

for (const [name, size] of targets) {
  writeFileSync(join(outDir, name), png(size, render(size)));
}

const big = png(256, render(256));
writeFileSync(join(outDir, "icon.ico"), ico(big));
console.log("icons written to", outDir);
