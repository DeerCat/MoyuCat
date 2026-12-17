/** 圆框眼镜：挂在 `face` 锚点、走 `over-face` 层。这一层在脸画完之后，所以镜片压在眼睛上，
 *  而不是被眼睛盖住。`types.ts` 的 Layer 注释早就把这条写死了（"Glasses must be `over-face`:
 *  mounted on `crown` they would slide off the eye line"），这里只是把那个位置填上。
 *
 *  ── 为什么框是浅色 ──
 *  三种深色花色的毛都是黑的（`furColor` #141314），黑框戴上去直接消失。米白框 + `INK_OUTLINE`
 *  细描边：黑毛上靠米白读，白背景上靠深线兜底（纯白猫整张脸就是那个"白背景"，靠的正是
 *  这条深线）。和鸭子、圣诞帽的「平涂 + 统一描边」是一个语汇，不引入渐变。
 *
 *  ── 几何 ──
 *  `face` 锚点的原点是头部局部 (0,0)，也就是 `drawFace` 里 `translate(faceTurnX * PARALLAX_FACE)`
 *  之后的那个原点。眼睛中心是 (±23, -1)、虹膜 rx 14.8 / ry 13.4（engine.ts:2372, 2389）。
 *  镜片内径取 16.2 —— 比虹膜大一点，框落在眼白/毛上，不切瞳孔。
 *
 *  镜片是**正圆**不是椭圆。猫眼是椭圆（14.8 × 13.4），镜片再跟成椭圆的话两条曲线几乎重合，
 *  读起来像给眼睛描了个边；正圆反而立刻读成"戴了眼镜"。
 *
 *  ── 镜腿 ──
 *  画了。原来省掉的理由是「正面视角只露一两个像素」，但戴上之后省掉反而像两片框浮在脸上。
 *  能画多长是量出来的：头部在眼高处的半宽约 49.8（设计单位），框外缘 42.2，所以只有 7~8
 *  单位可走。末端收窄到 0.35 宽、顶到 50.2 —— 细到被轮廓吃掉，才像伸进毛里，而不是一根
 *  方头短棍。几何与 `sunglasses.ts` 的 `temple` 是同一套（同一颗头、同一副框外缘），那边改了
 *  记得同步，否则两件装饰的镜腿会长短不一。
 *
 *  glasses-local 空间：原点在两眼正中、-y 向上，x 向右。 */

import { INK_OUTLINE, type Decoration } from "./types";

/** 镜片中心与眼睛中心重合。 */
const EYE_X = 23;
const EYE_Y = -1;

/** 框的内外半径。两者之差 3.4 就是框的厚度。 */
const R_IN = 16.2;
const R_OUT = 19.6;

/** 米白框。比纯白低一档，白背景上不会和底色糊成一片。 */
const FRAME = "#fbf8f0";
/** 镜片只加一层极淡的蓝，暗示玻璃；再重就压住瞳孔的对比了。 */
const LENS = "rgba(186, 212, 232, 0.20)";
const EDGE = 1.2;

const TAU = Math.PI * 2;

/** 一圈环形路径：外圆顺时针、内圆逆时针，nonzero 填充自动挖洞。
 *  两个 arc 起点都在角度 0（右侧），所以**不能** closePath —— 那条收口线是径向的，
 *  填充时会在框上留一道缝合缝。arc 本身首尾相接，描边不需要闭合。 */
function ring(ctx: CanvasRenderingContext2D, cx: number) {
  ctx.beginPath();
  ctx.arc(cx, EYE_Y, R_OUT, 0, TAU);
  ctx.arc(cx, EYE_Y, R_IN, 0, TAU, true);
}

/** 鼻梁：连接两片内缘的一条有厚度的弧。上拱，因为正面看眼镜的鼻梁都架在鼻根上，
 *  画平会像一根横杠把两只眼连成护目镜。 */
function bridge(ctx: CanvasRenderingContext2D) {
  const inner = EYE_X - R_IN;
  ctx.beginPath();
  ctx.moveTo(-inner, EYE_Y - 2.2);
  ctx.quadraticCurveTo(0, EYE_Y - 7.0, inner, EYE_Y - 2.2);
  ctx.lineTo(inner, EYE_Y + 1.4);
  ctx.quadraticCurveTo(0, EYE_Y - 3.4, -inner, EYE_Y + 1.4);
  ctx.closePath();
}

/** 镜腿：正面视角只看得见「框外缘 → 耳前」那一小段，再往后就被头挡住了。
 *  起点压在框上，终点 50.2 贴着头部剪影；末端收窄，方头会读成「框上多了个钩」。
 *  参数与 `sunglasses.ts` 的 `temple` 一致，那边改了这里要跟。 */
function temple(ctx: CanvasRenderingContext2D, side: number) {
  const x0 = side * (EYE_X + R_OUT - 1.6);
  const x1 = side * 50.2;
  const y0 = EYE_Y - 5.2;
  const y1 = EYE_Y - 7.6;
  const half = 1.5;
  const mx = (x0 + x1) / 2;
  const my = (y0 + y1) / 2;
  ctx.beginPath();
  ctx.moveTo(x0, y0 - half);
  ctx.quadraticCurveTo(mx, my - half - 0.4, x1, y1 - half * 0.35);
  ctx.lineTo(x1, y1 + half * 0.35);
  ctx.quadraticCurveTo(mx, my + half - 0.4, x0, y0 + half);
  ctx.closePath();
}

function draw(ctx: CanvasRenderingContext2D) {
  /* 顺序：镜片 → 框 → 鼻梁。镜片先填，框的后半圈才能压在镜片边缘上，
     不然镜片那层半透明会在框上叠一道更深的边。 */
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.arc(side * EYE_X, EYE_Y, R_IN, 0, TAU);
    ctx.fillStyle = LENS;
    ctx.fill();
  }

  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = EDGE;
  for (const side of [-1, 1]) {
    ring(ctx, side * EYE_X);
    ctx.fillStyle = FRAME;
    ctx.fill();
    ring(ctx, side * EYE_X);
    ctx.stroke();
  }

  bridge(ctx);
  ctx.fillStyle = FRAME;
  ctx.fill();
  ctx.stroke();

  /* 镜腿最后画：起点压在框上，先画的话会被框的填充盖掉接缝。 */
  for (const side of [-1, 1]) {
    temple(ctx, side);
    ctx.fillStyle = FRAME;
    ctx.fill();
    ctx.stroke();
  }
}

export const glasses: Decoration = {
  id: "glasses",
  label: "圆框眼镜",
  anchor: "face",
  layer: "over-face",
  // 框外缘 ±42.2，镜腿末端 ±50.2（贴着头部剪影）；框顶 -20.6、框底 18.6。
  ink: { x0: -51, y0: -21, x1: 51, y1: 19 },
  /* 面部件整个长在头里面，不吃穿透轮廓那条上限，所以大小能一直放到 1.5；下限 0.8 是用户
     要的范围 —— 再小镜片就缩进虹膜里，读不成眼镜了。 */
  scaleRange: [0.8, 1.5],
  draw,
  mount: { dx: 0, dy: 0, scale: 1, tilt: 0 }
};
