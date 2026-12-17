/* Dev-only calibration harness for the decoration layer. The pet is drawn by the real engine and the
   decoration is painted through the production hook (engine.onLayer -> drawLayer), so what this page
   shows is exactly what ships -- including which part of the cat ends up in front of it.
   Only the Mount is adjustable here; occlusion stays at its shipped default (the `occlude` map is
   still passed through, but the page no longer offers a switch for it). A decoration's own geometry
   is fixed in its file. Nothing here persists: refresh puts the shipped constants back. */

import { PetEngine, skinById } from "./engine";
import {
  BEHIND_CAT,
  DEFAULT_EQUIPPED,
  REGISTRY,
  drawLayer,
  layerFor,
  type AnchorName,
  type Decoration,
  type Layer,
  type Mount
} from "./decorations";

const DESIGN_W = 420;
const DESIGN_H = 440;

const url = new URLSearchParams(location.search);
const CROPS = { head: [150, 40, 96, 96], full: [0, 0, DESIGN_W, DESIGN_H] };
let cropKey = (url.get("view") ?? "head") as keyof typeof CROPS;
let crop = CROPS[cropKey] ?? CROPS.head;
let zoom = Number(url.get("zoom") ?? (cropKey === "head" ? 5 : 1.2)) || 1;
const dpr = Number(url.get("dpr") ?? 1) || 1;
/* ?still=1 keeps the rAF loop off so the page is frozen at exactly the bootstrap frame -- the only
   reproducible pose, which is how a move of the layer boundaries gets checked pixel for pixel. */
const still = url.get("still") === "1";

const host = document.getElementById("stage")!;
const view = document.createElement("canvas");
view.style.imageRendering = "pixelated";
host.appendChild(view);
const viewCtx = view.getContext("2d")!;
const info = document.createElement("div");
info.className = "info";
host.appendChild(info);

const src = document.createElement("canvas");
src.width = Math.round(DESIGN_W * dpr);
src.height = Math.round(DESIGN_H * dpr);
src.style.width = `${DESIGN_W}px`;
src.style.height = `${DESIGN_H}px`;
const engine = new PetEngine(src, skinById(url.get("skin") ?? undefined));
engine.resize(DESIGN_W, DESIGN_H, dpr);
engine.show = { cat: true, desk: true };

/* Live copies of the shipped constants: the sliders move these, 打印参数 prints them, and the numbers
   get pasted back into the decoration file as its `mount`. */
const equipped: Partial<Record<AnchorName, string>> = { ...DEFAULT_EQUIPPED };
/* ?deco=<id> pre-selects one piece so a link can deep-link to the decoration being calibrated, instead
   of always landing on the shipped default. */
const decoParam = url.get("deco");
if (decoParam) {
  const target = REGISTRY.find((d) => d.id === decoParam);
  if (target) equipped[target.anchor] = target.id;
}
const mounts: Record<string, Mount> = Object.fromEntries(REGISTRY.map((d) => [d.id, { ...d.mount }]));
/* Absent id = the layer the piece ships with; only an explicit false means "tuck it under the cat". */
const occlude: Record<string, boolean> = {};

engine.onLayer = (layer: Layer, ctx: CanvasRenderingContext2D, state) =>
  drawLayer(ctx, layer, (name) => engine.anchorFrame(name), equipped, mounts, occlude, state);

let vnow = 0;
let live = true;

const selected = () => REGISTRY.find((d) => equipped[d.anchor] === d.id) ?? null;

/* The view canvas stands in for the pet window, so the pointer drives the same head turn the
   app gets from the global hook. */
view.addEventListener("pointermove", (e) => {
  const r = view.getBoundingClientRect();
  engine.mouseMove(
    e.clientX / window.innerWidth,
    e.clientY / window.innerHeight,
    (crop[0] + ((e.clientX - r.left) / r.width) * crop[2]) / DESIGN_W,
    (crop[1] + ((e.clientY - r.top) / r.height) * crop[3]) / DESIGN_H,
    vnow
  );
});

function fit() {
  view.width = Math.round(crop[2] * zoom);
  view.height = Math.round((view.width * crop[3]) / crop[2]);
}

function tick(dt = 16.7) {
  vnow += dt;
  engine.frame(vnow);
  viewCtx.fillStyle = getComputedStyle(document.body).backgroundColor || "#fff";
  viewCtx.fillRect(0, 0, view.width, view.height);
  viewCtx.imageSmoothingEnabled = false;
  viewCtx.drawImage(src, crop[0] * dpr, crop[1] * dpr, crop[2] * dpr, crop[3] * dpr, 0, 0, view.width, view.height);
  const d = selected();
  if (!d) {
    info.textContent = "未装备";
    return;
  }
  const f = engine.anchorFrame(d.anchor);
  const deg = 57.29578;
  const layer = layerFor(d, occlude);
  info.textContent =
    `${d.label} @ ${d.anchor} (${layer}${layer === BEHIND_CAT ? " · 藏在猫后" : ""}) · ` +
    `帧 ${f.x.toFixed(1)}, ${f.y.toFixed(1)} · ` +
    `转角 ${(f.angle * deg).toFixed(2)}° · ink 高 ${d.ink.y1 - d.ink.y0}`;
}

function loop() {
  tick();
  if (live) requestAnimationFrame(loop);
}

/* ---------------------------------------------------------------- controls */

const panel = document.getElementById("panel")!;

function section(title: string, note = "") {
  const h = document.createElement("div");
  h.className = "group";
  h.textContent = title;
  const s = document.createElement("span");
  s.className = "note";
  s.textContent = note;
  h.appendChild(s);
  panel.appendChild(h);
}

type Spec = { key: keyof Mount; label: string; min: number; max: number; step: number };

const MOUNT_KEYS: Spec[] = [
  { key: "dx", label: "左右站姿", min: -26, max: 26, step: 0.5 },
  { key: "dy", label: "陷入锚点", min: -12, max: 12, step: 0.5 },
  { key: "scale", label: "大小", min: 0.35, max: 1.2, step: 0.01 },
  { key: "tilt", label: "倾倒 °", min: -25, max: 25, step: 0.5 }
];

/** 标定页的默认上限（1.2）只对没声明 `scaleRange` 的件生效；声明了的按件来，和设置面板同一套数。 */
function keysFor(d: Decoration): Spec[] {
  const range = d.scaleRange;
  if (!range) return MOUNT_KEYS;
  return MOUNT_KEYS.map((s) => (s.key === "scale" ? { ...s, min: range[0], max: range[1] } : s));
}

section("装饰", "内部几何不可调");
const pick = document.createElement("div");
pick.className = "sec";
panel.appendChild(pick);

const rows: { spec: Spec; box: HTMLInputElement; out: HTMLSpanElement }[] = [];
let mountHost = document.createElement("div");
mountHost.className = "sec";

function option(label: string, anchor: AnchorName | null, id: string | null) {
  const row = document.createElement("label");
  const box = document.createElement("input");
  box.type = "radio";
  box.name = "deco";
  box.checked = id !== null ? equipped[anchor!] === id : Object.keys(equipped).length === 0;
  box.addEventListener("change", () => {
    for (const key of Object.keys(equipped) as AnchorName[]) delete equipped[key];
    if (anchor && id) equipped[anchor] = id;
    buildMountRows();
    if (!live) tick(0);
  });
  row.append(box, document.createTextNode(label));
  pick.appendChild(row);
}

option("不装", null, null);
for (const d of REGISTRY) option(`${d.label} · ${d.anchor} · ${d.layer}`, d.anchor, d.id);

/* tilt is authored in degrees for readability and stored in radians. */
const deg = (rad: number) => rad * 57.29578;
const read = (k: Spec, m: Mount) => (k.key === "tilt" ? deg(m.tilt) : m[k.key]);

function buildMountRows() {
  const d = selected();
  mountHost.remove();
  mountHost = document.createElement("div");
  mountHost.className = "sec";
  rows.length = 0;
  panel.insertBefore(mountHost, btns);
  if (!d) return;
  const m = mounts[d.id];
  for (const spec of keysFor(d)) {
    const row = document.createElement("label");
    row.textContent = spec.label;
    const out = document.createElement("span");
    out.className = "val";
    const box = document.createElement("input");
    box.type = "range";
    box.min = String(spec.min);
    box.max = String(spec.max);
    box.step = String(spec.step);
    box.value = String(read(spec, m));
    out.textContent = box.value;
    box.addEventListener("input", () => {
      const v = Number(box.value);
      out.textContent = box.value;
      if (spec.key === "tilt") m.tilt = v / 57.29578;
      else m[spec.key] = v;
      if (!live) tick(0);
    });
    row.append(box, out);
    mountHost.appendChild(row);
    rows.push({ spec, box, out });
  }
}

const btns = document.createElement("div");
btns.className = "sec";
panel.appendChild(btns);
function button(label: string, on: () => string) {
  const b = document.createElement("button");
  b.textContent = label;
  b.addEventListener("click", () => (b.textContent = on()));
  btns.appendChild(b);
}
button("暂停", () => {
  live = !live;
  if (live) loop();
  return live ? "暂停" : "播放";
});
button("整体", () => {
  cropKey = cropKey === "head" ? "full" : "head";
  crop = CROPS[cropKey];
  zoom = cropKey === "head" ? 5 : 1.2;
  fit();
  if (!live) tick(0);
  return cropKey === "head" ? "整体" : "只看头";
});
button("复位", () => {
  const d = selected();
  if (d) Object.assign(mounts[d.id], d.mount);
  buildMountRows();
  if (!live) tick(0);
  return "复位";
});
button("打印参数", () => {
  const d = selected();
  console.log(d ? `${d.id} mount = ${JSON.stringify(mounts[d.id])}` : "未装备");
  return "打印参数";
});

fit();
buildMountRows();
for (let i = 0; i < 120; i++) tick();
if (!still) loop();
