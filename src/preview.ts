import { PetEngine, skinById } from "./engine";
import { agentTone, type AgentStatus } from "./agentCompanion";
import { KEYS as PREVIEW_KEYS } from "./keyboard";
import {
  DEFAULT_EAR,
  DEFAULT_MOTION,
  DEFAULT_SHAPE,
  PET_PARAMS,
  POSE_EAR,
  POSES,
  applyParams,
  applyPoseOverrides,
  poseWeights,
  resetParams,
  resetPoseOverrides,
  resolveEar,
  type EarParams
} from "./petParams";

const DESIGN_W = 420;
const DESIGN_H = 440;

type ViewName = "cat" | "desk" | "all";
/** Only ever inputs: what the ear angle and the head turn end up as is derived from these by the
 *  engine's own springs and the 动作参数 gains, and is reported back once it has settled. */
type Pose = Partial<{
  annoyance: number;
  energy: number;
  sleep: number;
  curiosity: number;
  spineLean: number;
}>;

/* 三个预览页默认都是 1:1 全貌，差别只在显示哪些层；需要局部放大时用 URL 的 crop/zoom。 */
const VIEWS: Record<ViewName, { crop: number[]; zoom: number; show: { cat: boolean; desk: boolean } }> = {
  cat: { crop: [0, 0, DESIGN_W, DESIGN_H], zoom: 1, show: { cat: true, desk: false } },
  desk: { crop: [0, 0, DESIGN_W, DESIGN_H], zoom: 1, show: { cat: false, desk: true } },
  all: { crop: [0, 0, DESIGN_W, DESIGN_H], zoom: 1, show: { cat: true, desk: true } }
};

const name = (document.body.dataset.view ?? "all") as ViewName;
const cfg = VIEWS[name] ?? VIEWS.all;
const params = new URLSearchParams(location.search);
const crop = (params.get("crop") ?? cfg.crop.join(","))
  .split(",")
  .map(Number)
  .slice(0, 4) as number[];
let zoom = Number(params.get("zoom") ?? cfg.zoom) || 1;

/** The app window is a fixed 420x440, so the design space already IS the model's
 *  aspect ratio: no letterboxing, origin pinned to the top-left. A preview page only
 *  moves that origin (crop) and magnifies uniformly, otherwise a silhouette step would
 *  read as slope that the shipped pet never has. */
const dpr = Number(params.get("dpr") ?? 1) || 1;

const host = document.getElementById("stage")!;
const view = document.createElement("canvas");
view.width = Math.round(crop[2] * zoom);
view.height = Math.round((view.width * crop[3]) / crop[2]);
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
const engine = new PetEngine(src, skinById(params.get("skin") ?? undefined));
engine.resize(DESIGN_W, DESIGN_H, dpr);
engine.show = { ...cfg.show };
const srcCtx = src.getContext("2d")!;

/* Live pointer for the gaze: the view canvas stands in for the pet window, so a pointer inside it
   is the window basis and the page is the only screen a browser can see. The reference has the same
   limitation, which is why its embedded mode drops the screen basis entirely (catEngine.ts:5042). */
view.addEventListener("pointermove", (e) => {
  const r = view.getBoundingClientRect();
  engine.mouseMove(
    e.clientX / window.innerWidth,
    e.clientY / window.innerHeight,
    (crop[0] + ((e.clientX - r.left) / r.width) * crop[2]) / DESIGN_W,
    (crop[1] + ((e.clientY - r.top) / r.height) * crop[3]) / DESIGN_H,
    vnow
  );
  if (!live) step(1);
});

let vnow = 0;
let live = false;
const pose: Pose = {};
const queue: { vk: number; at: number }[] = [];
const ups: { vk: number; at: number }[] = [];
/* Declared here, filled by the panel below: the warm-up frames run tick() long before the
   controls exist, and reading a `let` that has not been initialised yet is a ReferenceError. */
let earNote: HTMLSpanElement | null = null;
let poseOut: HTMLSpanElement | null = null;

/** Pins the pose the calibration is being read at. These are the engine's own input states, so
 *  pinning them is enough: the ear angle and the head turn are then whatever the 动作参数 gains
 *  and the springs make of them, which is the point of showing them. */
function applyPose() {
  const e = engine as any;
  if (pose.annoyance !== undefined) e.annoyance = pose.annoyance;
  if (pose.energy !== undefined) e.energy = pose.energy;
  if (pose.sleep !== undefined) e.sleepAmount = pose.sleep;
  if (pose.curiosity !== undefined) e.curiosity = pose.curiosity;
  if (pose.spineLean !== undefined) e.spineLean = pose.spineLean;
}

function fit() {
  view.width = Math.round(crop[2] * zoom);
  view.height = Math.round((view.width * crop[3]) / crop[2]);
  info.textContent = `源 ${src.width}×${src.height} (dpr ${dpr}) · 取景 ${crop.join(",")} · ×${(view.width / crop[2]).toFixed(3)} · 显示 ${view.width}×${view.height}`;
}

function blit() {
  viewCtx.fillStyle = pageBackground();
  viewCtx.fillRect(0, 0, view.width, view.height);
  viewCtx.imageSmoothingEnabled = false;
  viewCtx.drawImage(
    src,
    crop[0] * dpr,
    crop[1] * dpr,
    crop[2] * dpr,
    crop[3] * dpr,
    0,
    0,
    view.width,
    view.height
  );
}

function pageBackground() {
  return getComputedStyle(document.body).backgroundColor || "#fff";
}

function tick(dt = 16.7) {
  vnow += dt;
  while (queue.length && vnow >= queue[0].at) {
    const item = queue.shift()!;
    engine.keyDown(item.vk, false, vnow);
    ups.push({ vk: item.vk, at: vnow + 110 });
  }
  while (ups.length && vnow >= ups[0].at) engine.keyUp(ups.shift()!.vk);
  /* Pinned before the frame, so the frame we are about to show is drawn from the pose rather than
     from whatever the previous frame's decay left behind. In live mode the engine owns its states. */
  if (!live) applyPose();
  engine.frame(vnow);
  blit();
  poseReadout();
}

function step(frames: number, dt = 16.7) {
  for (let i = 0; i < frames; i++) tick(dt);
}

/* 140 帧而不是 120。引擎的首次眨眼排在第 2000 ms（`nextBlinkAt = 2_000`），而 120 帧
 * × 16.7 ms = 2004 —— 正好跨过去，于是静态页永远停在眨眼走到 74% 的那一帧：眼睛被压成横
 * 缝，看起来像这只猫天生眯眼。多跑 20 帧让这次眨眼走完，页面停在睁眼状态。 */
step(140);

function loop() {
  if (live) {
    step(1);
    requestAnimationFrame(loop);
  }
}

/* ---------------------------------------------------------------- controls */

const panel = document.getElementById("panel")!;
panel.classList.add("panel-scroll");
/* 顶部常驻控制条：播放、图层、AI 状态等按钮平铺在这里，下面才是要滚动的参数区。 */
const topTools = document.createElement("div");
topTools.className = "toptools";
panel.appendChild(topTools);
const scroller = document.createElement("div");
scroller.className = "scroll";
panel.appendChild(scroller);

function section(parent: HTMLElement, title: string, note = "") {
  const h = document.createElement("div");
  h.className = "group";
  h.textContent = title;
  const s = document.createElement("span");
  s.className = "note";
  s.textContent = note;
  h.appendChild(s);
  parent.appendChild(h);
  return s;
}

/* The action chooser stays on screen: it decides which pose the ear sliders write into. */
const actionPick = document.createElement("div");
actionPick.className = "sec";
scroller.appendChild(actionPick);
section(actionPick, "动作", "选一个 → 再标定它");

/* Three tabs instead of one long column, so nothing needs scrolling to reach. */
const tabBody = document.createElement("div");
tabBody.className = "sec";
const tabBar = document.createElement("div");
tabBar.className = "tabs";
scroller.append(tabBar, tabBody);

const BASE = "基准";
let activePose: string = BASE;

/** The ear sliders address base+delta of the selected pose and write back only the delta,
 *  so calibrating 飞机耳 cannot move the ears of any other pose. */
const earTarget: Record<string, number> = {};
for (const key of Object.keys(DEFAULT_EAR) as (keyof EarParams)[]) {
  Object.defineProperty(earTarget, key, {
    enumerable: true,
    get: () => PET_PARAMS.ear[key] + (activePose === BASE ? 0 : POSE_EAR[activePose][key] ?? 0),
    set: (v: number) => {
      if (activePose === BASE) PET_PARAMS.ear[key] = v;
      else POSE_EAR[activePose][key] = v - PET_PARAMS.ear[key];
    }
  });
}

type Spec = { key: string; label: string; min: number; max: number; step: number };

const POSE_KEYS: Spec[] = [
  { key: "annoyance", label: "烦躁", min: 0, max: 1, step: 0.01 },
  { key: "energy", label: "兴奋", min: 0, max: 1, step: 0.01 },
  { key: "sleep", label: "困", min: 0, max: 1, step: 0.01 },
  { key: "curiosity", label: "好奇", min: 0, max: 1, step: 0.01 },
  { key: "spineLean", label: "侧倾", min: -1, max: 1, step: 0.01 }
];

const EAR_KEYS: Spec[] = [
  { key: "height", label: "耳高", min: 40, max: 78, step: 0.5 },
  { key: "width", label: "耳宽", min: 20, max: 66, step: 0.5 },
  { key: "lean", label: "静息外倾", min: 0, max: 0.9, step: 0.005 },
  { key: "round", label: "耳尖圆度", min: 0, max: 16, step: 0.5 },
  { key: "bowUpper", label: "上耳缘弧度", min: 0, max: 2, step: 0.01 },
  { key: "bowLower", label: "下耳缘弧度", min: 0, max: 2, step: 0.01 },
  { key: "bowPos", label: "弧度位置", min: 0.02, max: 0.62, step: 0.01 },
  { key: "foldShort", label: "折叠缩短", min: 0, max: 0.6, step: 0.01 },
  { key: "drop", label: "压平下沉", min: 0, max: 20, step: 0.5 },
  { key: "spread", label: "压平外移", min: 0, max: 16, step: 0.5 },
  { key: "perkLean", label: "竖耳转角增益", min: 0, max: 1.2, step: 0.01 },
  { key: "pivotY", label: "耳根高度", min: -20, max: 0, step: 0.5 },
  { key: "rootCx", label: "双耳间距", min: 0, max: 30, step: 0.5 },
  { key: "rootOutY", label: "外根高低", min: -50, max: 16, step: 0.5 },
  { key: "rootInY", label: "内根高低", min: -34, max: 16, step: 0.5 },
  { key: "rootInRatio", label: "内根收进", min: 0.2, max: 1, step: 0.01 }
];

/* Ranges for the three contour knobs, plus the two
 *  measurements that are ours: how high the crown sits and where the head rides. */
const SHAPE_KEYS: Spec[] = [
  { key: "headWidth", label: "头宽", min: 0.78, max: 1.32, step: 0.01 },
  { key: "jawSquareness", label: "下颌方度", min: 0, max: 1, step: 0.01 },
  { key: "neckWidth", label: "颈宽", min: 0.9, max: 1.05, step: 0.01 },
  { key: "bodyChubbiness", label: "躯干宽", min: 0.8, max: 1.25, step: 0.01 },
  { key: "crownLift", label: "冠顶抬高", min: 0, max: 40, step: 0.5 },
  { key: "headT", label: "头位高低", min: 0.15, max: 0.35, step: 0.005 },
  { key: "armLineInset", label: "肢体线内收", min: 0.4, max: 1.1, step: 0.01 },
  { key: "plantedShift", label: "撑地斜臂内收", min: -10, max: 30, step: 0.5 },
  { key: "shoulderLift", label: "肩部抬高", min: -10, max: 34, step: 0.5 },
  { key: "idleLegFill", label: "静息前腿提亮", min: 0, max: 0.25, step: 0.005 },
  { key: "plantedLineWidth", label: "撑地臂线对加宽", min: 0.6, max: 1.6, step: 0.01 },
  { key: "plantedLineSpan", label: "撑地臂线对加长", min: 0.6, max: 1.8, step: 0.01 }
];

const MOTION_KEYS: Spec[] = [
  { key: "perkStiffness", label: "竖耳弹簧刚度", min: 200, max: 2000, step: 10 },
  { key: "perkDamping", label: "竖耳弹簧阻尼", min: 5, max: 60, step: 0.5 },
  { key: "energy", label: "兴奋→竖耳", min: 0, max: 0.6, step: 0.01 },
  { key: "curiosity", label: "好奇→竖耳", min: 0, max: 0.6, step: 0.01 },
  { key: "annoyance", label: "烦躁→压平", min: 0, max: 1.5, step: 0.01 },
  { key: "sleep", label: "困→压平", min: 0, max: 0.6, step: 0.01 },
  { key: "flickDecay", label: "耳抖衰减", min: 2, max: 20, step: 0.5 },
  { key: "flickLean", label: "耳抖幅度", min: 0, max: 0.4, step: 0.01 },
  { key: "tiltStiffness", label: "转头弹簧刚度", min: 20, max: 300, step: 5 },
  { key: "tiltDamping", label: "转头弹簧阻尼", min: 5, max: 40, step: 0.5 },
  { key: "tiltGain", label: "转头增益", min: 0, max: 0.04, step: 0.001 },
  { key: "fidget", label: "自发转头", min: 0, max: 20, step: 0.5 },
  { key: "leanCursor", label: "跟随光标侧倾", min: 0, max: 2, step: 0.01 },
  { key: "leanMouse", label: "用鼠标时侧倾", min: 0, max: 1.5, step: 0.01 },
  { key: "leanMouseCursorDamp", label: "用鼠标时光标侧倾残留", min: 0, max: 1, step: 0.01 },
  { key: "leanCrouch", label: "侧倾→上身下沉", min: 0, max: 30, step: 0.5 },
  { key: "typeCrouch", label: "打字→上身下沉", min: 0, max: 24, step: 0.5 },
  { key: "gazeLocalGainX", label: "对视横向增益", min: 1, max: 3.5, step: 0.05 },
  { key: "gazeLocalGainY", label: "对视纵向增益", min: 1, max: 3.5, step: 0.05 },
  { key: "gazeHaloNear", label: "对视内圈", min: 0.1, max: 0.6, step: 0.01 },
  { key: "gazeHaloFar", label: "对视外圈", min: 0.4, max: 1.3, step: 0.01 },
  { key: "gazeRestDelay", label: "静息松开延迟(s)", min: 0, max: 8, step: 0.1 },
  { key: "gazeRestRamp", label: "静息回正时长(s)", min: 0.1, max: 8, step: 0.1 },
  { key: "gazeGlanceHold", label: "瞟视停留(s)", min: 0.2, max: 4, step: 0.1 },
  { key: "gazeGlanceEveryMin", label: "瞟视间隔下限(s)", min: 1, max: 30, step: 0.5 },
  { key: "gazeGlanceEverySpan", label: "瞟视间隔追加(s)", min: 0, max: 20, step: 0.5 },
  { key: "gazeGlanceRate", label: "瞟视转头速度", min: 1, max: 20, step: 0.5 },
  { key: "idleTiltChance", label: "静息歪头概率", min: 0, max: 1, step: 0.05 },
  { key: "idleTiltAngle", label: "静息歪头角度", min: 0, max: 0.25, step: 0.005 },
  { key: "idleTiltHold", label: "静息歪头停留(s)", min: 0.4, max: 4, step: 0.1 },
  { key: "idleTiltRate", label: "静息歪头速度", min: 1, max: 20, step: 0.5 },
  { key: "phoneAfterRestMin", label: "刷手机起始延迟(s)", min: 0, max: 20, step: 0.5 },
  { key: "phoneAfterRestSpan", label: "刷手机延迟追加(s)", min: 0, max: 20, step: 0.5 },
  { key: "phoneChance", label: "静息刷手机概率", min: 0, max: 1, step: 0.05 },
  { key: "phoneHoldMin", label: "刷手机停留下限(s)", min: 1, max: 30, step: 0.5 },
  { key: "phoneHoldSpan", label: "刷手机停留追加(s)", min: 0, max: 20, step: 0.5 },
  { key: "phoneSwipeMin", label: "上划轮询下限(s)", min: 0.2, max: 12, step: 0.1 },
  { key: "phoneSwipeSpan", label: "上划轮询追加(s)", min: 0, max: 12, step: 0.1 },
  { key: "phoneSwipeChance", label: "上划触发概率", min: 0, max: 1, step: 0.05 },
  { key: "phoneSwipeTime", label: "上划时长(s)", min: 0.05, max: 1.6, step: 0.01 },
  { key: "phoneEndChance", label: "静息收尾刷手机概率", min: 0, max: 1, step: 0.05 },
  { key: "phoneTilt", label: "刷手机歪头(rad)", min: 0, max: 0.2, step: 0.005 },
  { key: "typeGazeGain", label: "打字→下看键盘", min: 0, max: 1, step: 0.01 },
  { key: "typeGazeRate", label: "打字下看速度", min: 1, max: 20, step: 0.5 },
  { key: "curiosityGain", label: "好奇增益", min: 0, max: 1, step: 0.01 },
  { key: "curiosityDecay", label: "好奇衰减", min: 0, max: 4, step: 0.05 }
];

const GROUPS: { title: string; hint: string; target: Record<string, number>; keys: Spec[]; settle: boolean }[] = [
  {
    title: "姿态",
    hint: "只有输入量：情绪与侧倾。竖耳角度和转头是这些量经动作参数算出来的，见下方收敛值；实时模式下不生效",
    target: pose as unknown as Record<string, number>,
    keys: POSE_KEYS,
    settle: true
  },
  {
    title: "动作参数",
    hint: "控制怎么动：弹簧软硬、多快压平、跟不跟鼠标，不控制长什么样",
    target: PET_PARAMS.motion as unknown as Record<string, number>,
    keys: MOTION_KEYS,
    settle: true
  },
  { title: "耳部形状", hint: "", target: earTarget, keys: EAR_KEYS, settle: false },
  {
    title: "躯干头部",
    hint: "头与躯干各是独立宽度，不是整体缩放。下颌方度过 0.35 才开始把腮部压成方角",
    target: PET_PARAMS.shape as unknown as Record<string, number>,
    keys: SHAPE_KEYS,
    settle: false
  }
];

const boxes: { box: HTMLInputElement; out: HTMLSpanElement; target: Record<string, number>; key: string }[] = [];

function refreshBoxes() {
  for (const b of boxes) {
    const v = b.target[b.key] ?? 0;
    b.box.value = String(v);
    b.out.textContent = String(v);
  }
}

const tabs: { btn: HTMLButtonElement; body: HTMLElement }[] = [];

/** What the gains and springs actually produced for the pinned pose. These two used to be sliders
 *  that overwrote the very numbers they claim to report. */
function poseReadout() {
  if (!poseOut) return;
  const p = readPose();
  poseOut.textContent = `竖耳 ${p.perk.toFixed(2)} · 转头 ${p.headAngle.toFixed(3)}`;
}

function showTab(i: number) {
  tabs.forEach((t, j) => {
    t.body.hidden = j !== i;
    t.btn.classList.toggle("on", j === i);
  });
  if (!live) step(1);
}

function poseNote() {
  if (!earNote) return;
  earNote.textContent =
    activePose === BASE
      ? "写入基准：所有动作共用"
      : `写入「${activePose}」的耳部增量：基准 ${earBaseText()}`;
}

function earBaseText() {
  const d = POSE_EAR[activePose] ?? {};
  const n = Object.keys(d).length;
  return n ? `已改 ${n} 项` : "暂无改动";
}

GROUPS.forEach((g, i) => {
  const btn = document.createElement("button");
  btn.textContent = g.title;
  btn.addEventListener("click", () => showTab(i));
  tabBar.appendChild(btn);
  const body = document.createElement("div");
  body.className = "sec";
  body.hidden = true;
  if (g.hint) section(body, "", g.hint);
  if (i === 2) earNote = section(body, "耳部形状", "");
  tabBody.appendChild(body);
  tabs.push({ btn, body });
  for (const k of g.keys) {
    const row = document.createElement("label");
    row.textContent = k.label;
    const out = document.createElement("span");
    out.className = "val";
    const box = document.createElement("input");
    box.type = "range";
    box.min = String(k.min);
    box.max = String(k.max);
    box.step = String(k.step);
    box.addEventListener("input", () => {
      g.target[k.key] = Number(box.value);
      out.textContent = box.value;
      markDirty();
      if (!live) (g.settle ? runIdle(60) : step(1));
    });
    row.append(box, out);
    body.appendChild(row);
    boxes.push({ box, out, target: g.target, key: k.key });
  }
  if (i === 0) poseOut = section(body, "收敛结果", "");
});
refreshBoxes();

/* ------------------------------------------------------------- calibration */

const STORE_KEY = "petcalib:v2";
const status = document.createElement("div");
status.className = "info";
scroller.appendChild(status);

function changedKeys() {
  const out: string[] = [];
  for (const [group, defaults] of [
    ["ear", DEFAULT_EAR],
    ["shape", DEFAULT_SHAPE],
    ["motion", DEFAULT_MOTION]
  ] as const) {
    const live = PET_PARAMS[group] as unknown as Record<string, number>;
    const base = defaults as unknown as Record<string, number>;
    for (const k of Object.keys(base)) if (live[k] !== base[k]) out.push(`${group}.${k}=${live[k]}`);
  }
  for (const p of POSES) {
    for (const [k, v] of Object.entries(POSE_EAR[p.name])) {
      if (typeof v === "number" && v !== 0) out.push(`${p.name}.${k}=${v > 0 ? "+" : ""}${Math.round(v * 1000) / 1000}`);
    }
  }
  return out;
}

function markDirty() {
  const c = changedKeys();
  status.textContent = c.length ? `与代码默认值不同：${c.join(" ")}` : "参数与代码默认值一致";
  poseNote();
}

function snapshot() {
  return JSON.stringify({ params: PET_PARAMS, poses: POSE_EAR, activePose, pose, crop, zoom }, null, 2);
}

function save() {
  localStorage.setItem(STORE_KEY, snapshot());
  markDirty();
  status.textContent += ` · 已保存 ${new Date().toLocaleTimeString()}`;
}

function load() {
  const raw = localStorage.getItem(STORE_KEY);
  if (!raw) return false;
  try {
    const s = JSON.parse(raw);
    applyParams(s.params);
    applyPoseOverrides(s.poses);
    if (typeof s.activePose === "string") activePose = s.activePose;
    const stored = (s.pose ?? {}) as Record<string, unknown>;
    for (const k of POSE_KEYS) {
      const v = stored[k.key];
      if (typeof v === "number") (pose as Record<string, number>)[k.key] = v;
    }
    // 取景只认 URL 参数与页面默认值，不回读存档：页面默认就是 1:1 全貌，避免标定时的放大
    // 取景把下一次打开卡在半只猫上。存档里仍保留 crop/zoom 供复制的 JSON 使用。
    refreshBoxes();
    fit();
    markDirty();
    runIdle(60);
    return true;
  } catch {
    return false;
  }
}

const calib = document.createElement("div");
calib.className = "row";
const mk = (label: string, fn: () => void) => {
  const b = document.createElement("button");
  b.textContent = label;
  b.addEventListener("click", fn);
  calib.appendChild(b);
};
mk("保存标定", save);
mk("重新载入", () => {
  if (!load()) status.textContent = "本地没有存过标定";
});
mk("恢复默认", () => {
  resetParams();
  resetPoseOverrides();
  refreshBoxes();
  markDirty();
  runIdle(60);
});
mk("复制JSON", () => {
  navigator.clipboard?.writeText(snapshot());
  status.textContent += " · JSON 已复制";
});
scroller.appendChild(calib);
if (!load()) markDirty();

const presets = document.createElement("div");
presets.className = "row";
const chips: { btn: HTMLButtonElement; name: string }[] = [];

function syncChips() {
  for (const c of chips) {
    const on = c.name === activePose;
    c.btn.classList.toggle("on", on);
  }
  poseNote();
  poseReadout();
}

function selectPose(name: string, applyState: boolean) {
  activePose = name;
  if (applyState) {
    /* Only the state axes, and written in place: the 姿态 sliders hold this object, and the ear
       angle the pose ends up at is the 动作参数 gains applied to them, not a value we set here. */
    const fields = pose as Record<string, number | undefined>;
    for (const k of POSE_KEYS) fields[k.key] = undefined;
    Object.assign(pose, POSES.find((x) => x.name === name)!.state);
    refreshBoxes();
    if (!live) runIdle(60);
  }
  syncChips();
  markDirty();
}

for (const p of POSES) {
  const b = document.createElement("button");
  b.textContent = p.name;
  b.addEventListener("click", () => selectPose(p.name, true));
  presets.appendChild(b);
  chips.push({ btn: b, name: p.name });
}
/** Editing the shared base is a choice like any pose, so it lives in the same row. */
const baseBtn = document.createElement("button");
baseBtn.textContent = BASE;
baseBtn.title = "耳部滑杆改基准，不影响任何单个动作";
baseBtn.addEventListener("click", () => selectPose(BASE, false));
presets.insertBefore(baseBtn, presets.firstChild);
chips.push({ btn: baseBtn, name: BASE });
actionPick.appendChild(presets);
syncChips();
showTab(0);

function addRow(build: (row: HTMLElement) => void, parent = panel) {
  const row = document.createElement("div");
  row.className = "row";
  build(row);
  parent.appendChild(row);
  return row;
}

function vkOf(ch: string): number | null {
  const c = ch.toUpperCase();
  if (c === " ") return 0x20;
  if (c === "↵" || c === "\n") return 0x0d;
  if (c.length !== 1) return null;
  return c.charCodeAt(0);
}

addRow((row) => {
  const box = document.createElement("input");
  box.type = "text";
  box.value = "the quick brown fox";
  box.size = 22;
  const b = document.createElement("button");
  b.textContent = "打字";
  b.addEventListener("click", () => {
    let at = vnow + 40;
    for (const ch of box.value) {
      const vk = vkOf(ch);
      if (vk === null) continue;
      queue.push({ vk, at });
      at += 95 + Math.random() * 90;
    }
    if (!live) runIdle(400);
  });
  const once = document.createElement("button");
  once.textContent = "单键";
  once.addEventListener("click", () => {
    const vk = vkOf(box.value.trim()[0] ?? "a");
    if (vk === null) return;
    engine.keyDown(vk, false, vnow);
    engine.keyUp(vk);
    if (!live) step(1);
  });
  const phone = document.createElement("button");
  phone.textContent = "刷手机";
  phone.addEventListener("click", () => {
    engine.triggerPhone(vnow);
    if (!live) runIdle(110);
  });
  row.append(box, b, once, phone);
}, actionPick);

addRow((row) => {
  const b = document.createElement("button");
  b.textContent = "移动鼠标";
  b.addEventListener("click", () => {
    for (let i = 1; i <= 12; i++) {
      // Synthetic orbit: the same point feeds both bases, since there is no real window to
      // place it in. The live pointer above is what calibrates the halo blend.
      const mx = 0.5 + 0.45 * Math.sin(i / 3);
      const my = 0.4 + 0.3 * Math.cos(i / 4);
      engine.mouseMove(mx, my, mx, my, vnow + i * 40);
      step(3);
    }
  });
  const dl = document.createElement("button");
  dl.textContent = "左键";
  dl.addEventListener("click", () => {
    engine.mouseDown("left", vnow);
    step(6);
    engine.mouseUp("left", vnow);
    runIdle(60);
  });
  const dr = document.createElement("button");
  dr.textContent = "右键";
  dr.addEventListener("click", () => {
    engine.mouseDown("right", vnow);
    step(6);
    engine.mouseUp("right", vnow);
    runIdle(60);
  });
  const wh = document.createElement("button");
  wh.textContent = "滚轮";
  wh.addEventListener("click", () => {
    engine.mouseWheel(3, vnow);
    runIdle(40);
  });
  row.append(b, dl, dr, wh);
}, actionPick);

addRow((row) => {
  const b = document.createElement("button");
  b.textContent = "播放/暂停";
  b.addEventListener("click", () => {
    live = !live;
    if (live) requestAnimationFrame(loop);
  });
  const bg = document.createElement("label");
  bg.textContent = "深色底";
  const cb = document.createElement("input");
  cb.type = "checkbox";
  cb.addEventListener("change", () => {
    document.body.style.background = cb.checked ? "#2b2f36" : "#fff";
    blit();
  });
  const layers = document.createElement("span");
  layers.textContent = "图层 ";
  for (const key of ["cat", "desk"] as const) {
    const l = document.createElement("label");
    l.textContent = key === "cat" ? "猫" : "键鼠";
    const c = document.createElement("input");
    c.type = "checkbox";
    c.checked = cfg.show[key];
    c.addEventListener("change", () => {
      engine.show[key] = c.checked;
      if (!live) step(1);
    });
    l.prepend(c);
    layers.appendChild(l);
  }
  const xray = document.createElement("label");
  xray.textContent = "透视头部";
  const xc = document.createElement("input");
  xc.type = "checkbox";
  xc.title = "身体（含颅骨）降到 0.3 透明度，看耳根埋在头里的哪一段";
  xc.addEventListener("change", () => {
    engine.bodyAlpha = xc.checked ? 0.3 : 1;
    if (!live) step(1);
  });
  xray.prepend(xc);
  layers.appendChild(xray);
  row.append(b, bg, layers);
}, topTools);

const AGENT_STATUSES: AgentStatus[] = ["working", "thinking", "waiting", "done", "error", "idle"];
const previewCharVks = PREVIEW_KEYS.filter((k) => k.kind === "char").map((k) => k.vks[0]);

addRow((row) => {
  const label = document.createElement("span");
  label.textContent = "AI 状态 ";
  row.appendChild(label);
  for (const status of AGENT_STATUSES) {
    const btn = document.createElement("button");
    btn.textContent = status;
    btn.addEventListener("click", () => {
      agentPreview(status);
      runIdle(50);
    });
    row.appendChild(btn);
  }
}, topTools);

function runIdle(frames: number) {
  for (let i = 0; i < frames; i++) {
    if (live) break;
    step(1);
  }
}

/* ------------------------------------------------------------ agent preview */
/* The real AgentCompanion runs on wall-clock setTimeout; the static preview runs on `vnow`.
 * Driving it here through the preview's own key queue keeps one clock. Only the *look* is
 * exercised (bubble + synthetic typing + mood tilt); scheduling/chime live in the controller. */
function agentPreview(status: AgentStatus, text?: string, count = 1) {
  const tone = agentTone(status);
  // 和正式链路一样把 tone 的图标、文字色和来源一起传进去：气泡是深色底，文字色省略会退回
  // 引擎默认的深色墨，变成"有气泡但看不清字"。
  if (status !== "idle")
    engine.showAgentMessage(
      text || tone.caption,
      tone.color,
      tone.icon,
      count,
      tone.life * 1000,
      vnow,
      tone.ink,
      "预览"
    );
  engine.setMoodTilt(tone.tilt);
  if (tone.typing) {
    const group = 3 + Math.floor(Math.random() * 8);
    for (let i = 0; i < group; i++) {
      queue.push({
        vk: previewCharVks[Math.floor(Math.random() * previewCharVks.length)],
        at: vnow + 60 + i * 90
      });
    }
    queue.sort((a, b) => a.at - b.at);
  }
  step(1);
  return { status, tone, queued: queue.length };
}

/* ------------------------------------------------------------ inspect API */

function png(rect?: number[], z = zoom) {
  const r = rect ?? crop;
  const out = document.createElement("canvas");
  out.width = Math.round(r[2] * z);
  out.height = Math.round((out.width * r[3]) / r[2]);
  const ctx = out.getContext("2d")!;
  ctx.fillStyle = pageBackground();
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(src, r[0] * dpr, r[1] * dpr, r[2] * dpr, r[3] * dpr, 0, 0, out.width, out.height);
  return out.toDataURL("image/png");
}

function pixels() {
  return srcCtx.getImageData(0, 0, src.width, src.height).data;
}

/** Leftmost (or rightmost) fully opaque fur pixel per row, read on the device grid and
 *  reported back in design units. A silhouette step shows up as a jump in slope. */
function edge(y0: number, y1: number, side: "L" | "R" = "L", x0 = 0, x1 = DESIGN_W) {
  const W = src.width;
  const d = pixels();
  const solid = (px: number, py: number) => {
    const i = (py * W + px) * 4;
    return d[i + 3] > 200 && (d[i] + d[i + 1] + d[i + 2]) / 3 < 120;
  };
  const a = Math.round(x0 * dpr);
  const b = Math.round(x1 * dpr);
  const rows: { y: number; x: number }[] = [];
  for (let py = Math.round(y0 * dpr); py <= Math.round(y1 * dpr); py++) {
    let found = -1;
    if (side === "L") {
      for (let px = a; px < b; px++) if (solid(px, py)) { found = px; break; }
    } else {
      for (let px = b - 1; px >= a; px--) if (solid(px, py)) { found = px; break; }
    }
    if (found >= 0) rows.push({ y: py / dpr, x: found / dpr });
  }
  const fmt = (v: number) => (dpr === 1 ? String(Math.round(v)) : v.toFixed(1));
  const lines: string[] = [];
  const bad: string[] = [];
  for (let i = 0; i < rows.length; i++) {
    const slope = i === 0 ? 0 : rows[i].x - rows[i - 1].x;
    const jump = i >= 2 ? slope - (rows[i - 1].x - rows[i - 2].x) : 0;
    lines.push(`y${fmt(rows[i].y)} x${fmt(rows[i].x)} dx${slope >= 0 ? "+" : ""}${slope.toFixed(1)} j${jump >= 0 ? "+" : ""}${jump.toFixed(1)}`);
    if (Math.abs(jump) >= 1.6) bad.push(`y${fmt(rows[i].y)} dx${slope >= 0 ? "+" : ""}${slope.toFixed(1)} j${jump >= 0 ? "+" : ""}${jump.toFixed(1)}`);
  }
  return { profile: lines.join("\n"), bad: bad.join(" | ") || "none", rows };
}

/** Topmost solid fur pixel per column, in design units. Lets a reference screenshot and
 *  our own silhouette be compared in the same normalised frame: x divided by the head
 *  half-width, y measured from the crown apex. */
function top(x0 = 60, x1 = 340) {
  const H = src.height;
  const d = pixels();
  const solid = (px: number, py: number) => {
    const i = (py * W + px) * 4;
    return d[i + 3] > 200 && (d[i] + d[i + 1] + d[i + 2]) / 3 < 120;
  };
  const W = src.width;
  const cols: { x: number; y: number }[] = [];
  for (let px = Math.round(x0 * dpr); px <= Math.round(x1 * dpr); px++) {
    let found = -1;
    for (let py = 0; py < H; py++) if (solid(px, py)) { found = py; break; }
    if (found >= 0) cols.push({ x: px / dpr, y: found / dpr });
  }
  return { cols, text: cols.map((c) => `${c.x.toFixed(0)}:${c.y.toFixed(1)}`).join(" ") };
}

/** Semi-transparent halo check: darkest non-fur pixel along the silhouette edge. */
function fringe(y0: number, y1: number) {
  const W = src.width;
  const d = pixels();
  const at = (px: number, py: number) => {
    const i = (py * W + px) * 4;
    return { a: d[i + 3], m: (d[i] + d[i + 1] + d[i + 2]) / 3 };
  };
  const out: string[] = [];
  for (let py = Math.round(y0 * dpr); py <= Math.round(y1 * dpr); py++) {
    let px = -1;
    for (let c = Math.round(100 * dpr); c < Math.round(320 * dpr); c++) {
      const p = at(c, py);
      if (p.a > 200 && p.m < 120) { px = c; break; }
    }
    if (px < 2 * dpr) continue;
    const left = at(px - Math.round(2 * dpr), py);
    if (left.a > 8) out.push(`y${(py / dpr).toFixed(1)} a${left.a}/rgb${Math.round(left.m)}`);
  }
  return out.join(" ") || "clean";
}

function readPose() {
  const e = engine as any;
  return {
    headAngle: +e.headAngle.toFixed(3),
    headX: Math.round(e.headX),
    headY: Math.round(e.headY),
    perk: +e.earPerk.x.toFixed(3),
    sleep: +e.sleepAmount.toFixed(2),
    energy: +e.energy.toFixed(2),
    ear: resolveEar({
      annoyance: e.annoyance,
      energy: e.energy,
      sleep: e.sleepAmount,
      curiosity: e.curiosity
    })
  };
}

Object.assign(window, {
  __engine: engine,
  __e: engine,
  __src: src,
  __canvas: src,
  __step: step,
  __pose: (p: Pose) => {
    Object.assign(pose, p);
    runIdle(60);
    return readPose();
  },
  __readPose: readPose,
  __param: (group: "ear" | "motion", v: Record<string, number>) => {
    Object.assign(PET_PARAMS[group], v);
    refreshBoxes();
    markDirty();
    step(1);
    return { ...PET_PARAMS[group] };
  },
  __params: () => JSON.parse(JSON.stringify(PET_PARAMS)),
  __calib: () => {
    const e = engine as any;
    const st = { annoyance: e.annoyance, energy: e.energy, sleep: e.sleepAmount, curiosity: e.curiosity };
    return {
      activePose,
      state: st,
      weights: Object.fromEntries(POSES.map((p, i) => [p.name, +poseWeights(st)[i].toFixed(3)])),
      deltas: JSON.parse(JSON.stringify(POSE_EAR)),
      resolved: resolveEar(st) as unknown as Record<string, number>
    };
  },
  __changed: changedKeys,
  __saved: () => localStorage.getItem(STORE_KEY),
  __setZoom: (z: number) => {
    zoom = z;
    fit();
    blit();
    return { zoom, size: `${view.width}x${view.height}` };
  },
  __setCrop: (rect: number[]) => {
    rect.slice(0, 4).forEach((v, i) => (crop[i] = v));
    fit();
    blit();
    return crop.join(",");
  },
  __png: png,
  __edge: edge,
  __top: top,
  __fringe: fringe,
  __dpr: dpr,
  __agent: agentPreview,
  __agentStep: (frames = 60) => {
    step(frames);
    return readPose();
  }
});

fit();
blit();
