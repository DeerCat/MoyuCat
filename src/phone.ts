/** 刷手机道具的画法与几何。这里只画、不管状态；引擎拿同一份几何摆爪子。
 *  手机举在身前，屏幕朝向猫自己（观众看到的是手机背面），屏幕光会反射到猫脸上：
 *  背面画机身、镜头模组和猫爪标，屏幕的冷光通过引擎在脸上叠一层反光。
 *  背面默认纯平（无近大远小），`pitch` 留作可调的前后俯仰量。 */
export const PHONE = {
  x: 196,
  y: 238,
  w: 48,
  h: 86,
  r: 10,
  tilt: -0.065,
  /** 前后俯仰量：负值顶边略放大、底边略缩窄；0 为纯平无透视（当前取值）。 */
  pitch: 0
};

/** 平面贴图四周留白，容纳按键与描边。 */
const PAD_X = 10;
const PAD_Y = 6;
/** 贴图按 3 倍分辨率缓存，缩放后仍保持边缘锐利。 */
const FLAT_SCALE = 3;
/** 透视结果画布的设计尺寸与缩放；中心对齐，上下左右留够透视外扩的余量。 */
const EX_W = 100;
const EX_H = 120;
const EX_SCALE = 3;

/** 取出/收回时的竖向滑距：presence 0 藏在下方，1 完全举到身前。 */
export function phoneSlide(presence: number): number {
  return (1 - presence) * 16;
}

function perspective(ry: number): number {
  const t = ry / (PHONE.h / 2);
  return 1 / (1 - PHONE.pitch * t);
}

/** 手机局部坐标 → 画面坐标（含横向倾斜、前后俯仰的近大远小与滑入偏移）。 */
export function phonePoint(lx: number, ly: number, slide = 0): { x: number; y: number } {
  const c = Math.cos(PHONE.tilt);
  const s = Math.sin(PHONE.tilt);
  const rx = lx * c - ly * s;
  const ry = lx * s + ly * c;
  const persp = perspective(ry);
  return { x: PHONE.x + rx * persp, y: PHONE.y + slide + ry * persp };
}

export interface PhoneScene {
  /** 0..1，已缓动的出现程度；0 不画。 */
  presence: number;
}

function rrect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

/** 按手机平面把背面所有细节画进一张居中贴图（不含外溢光晕）。 */
function renderFlat(): HTMLCanvasElement {
  const { w, h, r } = PHONE;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round((w + PAD_X * 2) * FLAT_SCALE);
  canvas.height = Math.round((h + PAD_Y * 2) * FLAT_SCALE);
  const ctx = canvas.getContext("2d")!;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.scale(FLAT_SCALE, FLAT_SCALE);
  ctx.translate((w + PAD_X * 2) / 2, (h + PAD_Y * 2) / 2);

  // 右侧电源键/音量键，先画在机身后面露出一小截。
  ctx.fillStyle = "#45516d";
  rrect(ctx, w / 2 - 1, -19, 2.6, 12, 1.3);
  ctx.fill();
  rrect(ctx, w / 2 - 1, -3, 2.6, 8, 1.3);
  ctx.fill();

  // 机身背面：深蓝灰渐变，边缘留一道被屏幕照亮的冷色高光。
  rrect(ctx, -w / 2, -h / 2, w, h, r);
  const back = ctx.createLinearGradient(0, -h / 2, 0, h / 2);
  back.addColorStop(0, "#323b52");
  back.addColorStop(0.5, "#232a3b");
  back.addColorStop(1, "#161b27");
  ctx.fillStyle = back;
  ctx.fill();
  ctx.lineWidth = 1.3;
  ctx.strokeStyle = "#5a6c93";
  ctx.stroke();

  // 机身边缘内收一圈细线，读起来像有一层壳/倒角，不是一块平板。
  rrect(ctx, -w / 2 + 1.8, -h / 2 + 1.8, w - 3.6, h - 3.6, r - 1.4);
  ctx.lineWidth = 0.9;
  ctx.strokeStyle = "rgba(165, 195, 255, 0.16)";
  ctx.stroke();

  // 左上镜头模组：圆角方台 + 两枚镜头 + 闪光灯 + 小传感器。
  const camW = 21;
  const camH = 24;
  const camX = -w / 2 + 5.2;
  const camY = -h / 2 + 5.2;
  rrect(ctx, camX, camY, camW, camH, 6.2);
  ctx.fillStyle = "#11141c";
  ctx.fill();
  ctx.lineWidth = 0.9;
  ctx.strokeStyle = "rgba(170, 200, 255, 0.18)";
  ctx.stroke();

  const lens = (cx: number, cy: number, rad: number) => {
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    const ring = ctx.createRadialGradient(cx - rad * 0.3, cy - rad * 0.35, rad * 0.15, cx, cy, rad);
    ring.addColorStop(0, "#3a4662");
    ring.addColorStop(0.55, "#171c29");
    ring.addColorStop(1, "#080a0f");
    ctx.fillStyle = ring;
    ctx.fill();
    ctx.lineWidth = 0.8;
    ctx.strokeStyle = "rgba(190, 215, 255, 0.28)";
    ctx.stroke();
    // 镜片上的冷色反光点
    ctx.beginPath();
    ctx.arc(cx - rad * 0.32, cy - rad * 0.34, rad * 0.26, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(160, 200, 255, 0.55)";
    ctx.fill();
  };
  lens(camX + 6.8, camY + 7.4, 4.4);
  lens(camX + 14.4, camY + 15.2, 4.4);

  // 闪光灯
  ctx.beginPath();
  ctx.arc(camX + 15.2, camY + 6.4, 1.55, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(255, 244, 205, 0.62)";
  ctx.fill();
  // 小传感器开孔
  ctx.beginPath();
  ctx.arc(camX + 6.6, camY + 17.2, 1.35, 0, Math.PI * 2);
  ctx.fillStyle = "#0a0c12";
  ctx.fill();

  // 背面小爪标：水平垂直居中（三趾 + 掌垫，暗黄绿色，和主题色呼应，不抢镜头）。
  const pawX = 0;
  const pawY = 0;
  ctx.fillStyle = "rgba(210, 242, 68, 0.42)";
  ctx.beginPath();
  ctx.ellipse(pawX, pawY + 2.6, 4.6, 3.6, 0, 0, Math.PI * 2);
  ctx.fill();
  for (const [dx, dy, rad] of [
    [-4.4, -1.8, 1.9],
    [0, -4.0, 2.0],
    [4.4, -1.8, 1.9]
  ] as const) {
    ctx.beginPath();
    ctx.arc(pawX + dx, pawY + dy, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  // 屏幕余光从机身边缘再勾一层薄亮边，特别是上沿/左沿。
  rrect(ctx, -w / 2 + 0.4, -h / 2 + 0.4, w - 0.8, h - 0.8, r - 0.4);
  const rim = ctx.createLinearGradient(-w / 2, -h / 2, w / 2, h / 2);
  rim.addColorStop(0, "rgba(150, 195, 255, 0.34)");
  rim.addColorStop(0.45, "rgba(150, 195, 255, 0.04)");
  rim.addColorStop(1, "rgba(120, 170, 255, 0.16)");
  ctx.lineWidth = 1.1;
  ctx.strokeStyle = rim;
  ctx.stroke();

  return canvas;
}

let flatSprite: HTMLCanvasElement | null = null;
let perspectiveSprite: HTMLCanvasElement | null = null;

/** 把平面贴图按行切成细条，逐行乘上随高度变化的透视缩放，拼出上窄下宽的背面。
 *  结果是静态的，只算一次；绘制时当一张图旋转、淡入即可。 */
function renderPerspective(): HTMLCanvasElement {
  const flat = flatSprite ?? (flatSprite = renderFlat());
  const { w, h } = PHONE;
  const out = document.createElement("canvas");
  out.width = EX_W * EX_SCALE;
  out.height = EX_H * EX_SCALE;
  const ctx = out.getContext("2d")!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  const designW = w + PAD_X * 2;
  const designH = h + PAD_Y * 2;
  const top = -designH / 2;
  const bottom = designH / 2;
  const cx = (EX_W / 2) * EX_SCALE;
  const cy = (EX_H / 2) * EX_SCALE;
  const step = 1;
  for (let y = top; y < bottom; y += step) {
    const y0 = y;
    const y1 = Math.min(bottom, y + step);
    const s0 = perspective(y0);
    const s1 = perspective(y1);
    const sm = perspective((y0 + y1) * 0.5);
    const dy0 = cy + y0 * s0 * EX_SCALE;
    const dy1 = cy + y1 * s1 * EX_SCALE;
    const dw = designW * sm * EX_SCALE;
    const sy = (y0 + designH / 2) * FLAT_SCALE;
    const sh = (y1 - y0) * FLAT_SCALE;
    // 相邻条带多压 1px，热区是机身实色，不会露出接缝。
    ctx.drawImage(flat, 0, sy, flat.width, sh, cx - dw / 2, dy0, dw, dy1 - dy0 + 1);
  }
  return out;
}

export function drawPhone(ctx: CanvasRenderingContext2D, scene: PhoneScene) {
  const p = scene.presence;
  if (p <= 0.001) return;
  const { x, y, w, h, tilt } = PHONE;
  ctx.save();
  ctx.translate(x, y + phoneSlide(p));
  ctx.rotate(tilt);

  // 屏幕背光从机身四周溢出的冷晕（屏幕朝猫，所以这里只画柔和外溢光）。
  const halo = ctx.createRadialGradient(0, 0, 16, 0, 0, h * 0.95);
  halo.addColorStop(0, `rgba(108, 168, 255, ${0.12 * p})`);
  halo.addColorStop(0.62, `rgba(108, 168, 255, ${0.055 * p})`);
  halo.addColorStop(1, "rgba(108, 168, 255, 0)");
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.ellipse(0, 0, w * 0.98, h * 0.95, 0, 0, Math.PI * 2);
  ctx.fill();

  // 纯平时直接画平面贴图，避开逐行重采样带来的边缘发虚。
  if (PHONE.pitch === 0) {
    const flat = flatSprite ?? (flatSprite = renderFlat());
    const fw = w + PAD_X * 2;
    const fh = h + PAD_Y * 2;
    ctx.globalAlpha = Math.min(1, p * 1.15);
    ctx.drawImage(flat, -fw / 2, -fh / 2, fw, fh);
    ctx.restore();
    return;
  }

  const sprite = perspectiveSprite ?? (perspectiveSprite = renderPerspective());
  ctx.globalAlpha = Math.min(1, p * 1.15);
  ctx.drawImage(sprite, -EX_W / 2, -EX_H / 2, EX_W, EX_H);
  ctx.restore();
}
