/** 圆框墨镜：`face` 锚点 + `over-face` 层。和 `glasses.ts` 抢同一个槽位（一个 anchor 只能装
 *  一件），面板里是一对互斥选项，不会同时戴上。
 *
 *  ── 和圆框眼镜的分工 ──
 *  圆框眼镜是「框 + 透明镜片」，读的是那圈米白，眼睛还看得见，像个斯文道具。
 *  这一件是「深色镜片」：眼睛透过来只剩一层暗影，靠一条斜高光暗示玻璃。所以参数反过来 ——
 *  片做大（16.6，圆框内径 16.2）、框做细（2.6，圆框 3.4），视觉重心从框移到片上。
 *
 *  ── 为什么片不是纯黑 ──
 *  毛是 #141314。片要是也填这个值，整块读成一个洞，边界只剩米白框在勾，看着像给眼睛套了
 *  两个圈而不是戴了墨镜。填 #202329（比毛亮三档）再压一条高光，才读成「深色玻璃」。
 *  注意这跟轮廓线那条教训不冲突：那里亮两档会变成一道多余的灰边，因为墨要冒充毛；
 *  这里镜片本来就不是毛，亮出来才对。
 *
 *  ── 高光不镜像 ──
 *  光只有一个方向。两片都往左上偏，才是同一副眼镜；镜像会读成两片各自被打光。
 *
 *  ── 镜腿 ──
 *  画了（`glasses.ts` 没画）。原来照抄它的理由「正面只露一两个像素」，戴上之后发现省掉反而
 *  像两片框浮在脸上。能画多长是量出来的：头部在眼高处的半宽约 49.8（设计单位），框外缘已经
 *  42.2，所以只有 7~8 单位可走。末端收窄到 0.35 宽、顶到 50.2 —— 细到被轮廓吃掉，才像伸进
 *  毛里，而不是一根方头短棍。
 *
 *  sunglasses-local 空间：原点在两眼正中、-y 向上，x 向右。 */

import { INK_OUTLINE, type Decoration } from "./types";

/** 镜片中心与眼睛中心重合（engine.ts 的 `drawEyes`：(±23, -1)）。 */
const EYE_X = 23;
const EYE_Y = -1;

/** 片半径、框厚。两者之和是外缘，鼻梁从内径起算，所以会压在框的内侧一点。 */
const R_LENS = 16.6;
const RIM = 2.6;
const R_OUT = R_LENS + RIM;

/** 半透明的深灰蓝玻璃。0.60 这个值不是随手取的：眼睛是黄绿 `eyeColor`，压上 0.60 的深色后
 *  合成成暗橄榄绿 —— 读作「玻璃后面的眼睛」，而不是两块黑板。三档实测的取舍：
 *  0.56 再亮一档就成浅茶色、镜片几乎只剩框；0.86 眼睛只剩一团暗影，等于戴眼罩。
 *  （原始版本是实心 `#202329`，用户 2026-12-14 反馈「墨镜完全看不到眼睛了」。） */
const LENS = "rgba(26, 29, 35, 0.60)";
/** 斜高光。0.62 的 alpha 压在深色片上是灰白，纯白会显得像贴纸反光。 */
const GLARE = "rgba(255, 255, 255, 0.62)";
/** 框沿用圆框眼镜的米白：黑毛上靠它读，白背景上靠 INK_OUTLINE 兜底。 */
const FRAME = "#fbf8f0";
/** 线条型装饰用 1.2 不用 OUTLINE 的 1.6 —— 框本身才 2.6 厚，1.6 会吃掉一半（见 README）。 */
const EDGE = 1.2;

const TAU = Math.PI * 2;

/** 一圈环形路径：外圆顺时针、内圆逆时针，nonzero 填充自动挖洞。
 *  两个 arc 起点都在角度 0（右侧），所以**不能** closePath —— 那条收口线是径向的，
 *  填充时会在框上留一道缝合缝。arc 本身首尾相接，描边不需要闭合。 */
function rim(ctx: CanvasRenderingContext2D, cx: number) {
  ctx.beginPath();
  ctx.arc(cx, EYE_Y, R_OUT, 0, TAU);
  ctx.arc(cx, EYE_Y, R_LENS, 0, TAU, true);
}

/** 鼻梁：连接两片内缘、上拱的一条有厚度的弧。画平会像一根横杠把两只眼连成护目镜。 */
function bridge(ctx: CanvasRenderingContext2D) {
  const inner = EYE_X - R_LENS;
  ctx.beginPath();
  ctx.moveTo(-inner, EYE_Y - 2.0);
  ctx.quadraticCurveTo(0, EYE_Y - 6.4, inner, EYE_Y - 2.0);
  ctx.lineTo(inner, EYE_Y + 1.2);
  ctx.quadraticCurveTo(0, EYE_Y - 3.2, -inner, EYE_Y + 1.2);
  ctx.closePath();
}

/** 镜腿：正面视角只看得见「框外缘 → 耳前」那一小段，再往后就被头挡住了。
 *
 *  能画多长是量出来的，不是拍的：头部在眼高处的半宽约 49.8（设计单位，量自整身截图），
 *  框外缘已经在 42.2，所以只有 7~8 单位可走。画到 49.4 就停 —— 正好落在剪影边缘上，
 *  收口的描边被轮廓吃掉，读作「镜腿钻进头里」；再往外就越过剪影，变成贴在头外的一根棍。
 *
 *  走势略上扬（-5.2 → -7.6）：正面看眼镜腿都挂在耳上方，画平会像两条水平的把手。 */
function temple(ctx: CanvasRenderingContext2D, side: number) {
  const x0 = side * (EYE_X + R_OUT - 1.6);
  const x1 = side * 50.2;
  const y0 = EYE_Y - 5.2;
  const y1 = EYE_Y - 7.6;
  const half = 1.5;
  const mx = (x0 + x1) / 2;
  const my = (y0 + y1) / 2;
  /* 末端收到 0.35 而不是等宽：等宽收口是个方头，读成「框上多了个钩」；
     收窄之后末端细到被轮廓吃掉，才像伸进毛里。 */
  ctx.beginPath();
  ctx.moveTo(x0, y0 - half);
  ctx.quadraticCurveTo(mx, my - half - 0.4, x1, y1 - half * 0.35);
  ctx.lineTo(x1, y1 + half * 0.35);
  ctx.quadraticCurveTo(mx, my + half - 0.4, x0, y0 + half);
  ctx.closePath();
}

function draw(ctx: CanvasRenderingContext2D) {
  for (const side of [-1, 1]) {
    const cx = side * EYE_X;

    ctx.beginPath();
    ctx.arc(cx, EYE_Y, R_LENS, 0, TAU);
    ctx.fillStyle = LENS;
    ctx.fill();

    /* 高光裁在片内：椭圆有一半在圆外，不裁的话会在框和毛上糊出一块灰。 */
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, EYE_Y, R_LENS, 0, TAU);
    ctx.clip();
    ctx.beginPath();
    ctx.ellipse(cx - 4.5, EYE_Y - 5.5, 8.4, 3.4, -0.62, 0, TAU);
    ctx.fillStyle = GLARE;
    ctx.fill();
    ctx.restore();

    /* 框后画：盖住镜片边缘，不然片那圈 AA 会在框内侧留一道更浅的缝。 */
    rim(ctx, cx);
    ctx.fillStyle = FRAME;
    ctx.fill();
    rim(ctx, cx);
    ctx.strokeStyle = INK_OUTLINE;
    ctx.lineWidth = EDGE;
    ctx.stroke();
  }

  bridge(ctx);
  ctx.fillStyle = FRAME;
  ctx.fill();
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = EDGE;
  ctx.stroke();

  /* 镜腿最后画：起点压在框上，先画的话会被框的填充盖掉接缝。 */
  for (const side of [-1, 1]) {
    temple(ctx, side);
    ctx.fillStyle = FRAME;
    ctx.fill();
    ctx.strokeStyle = INK_OUTLINE;
    ctx.lineWidth = EDGE;
    ctx.stroke();
  }
}

export const sunglasses: Decoration = {
  id: "sunglasses",
  label: "圆框墨镜",
  anchor: "face",
  layer: "over-face",
  // 框外缘 ±42.2，镜腿末端 ±50.2（贴着头部剪影）；框顶 -20.2、框底 18.2。
  ink: { x0: -51, y0: -21, x1: 51, y1: 19 },
  /* 与 `glasses.ts` 同一格、同一套可调范围：两件互斥，滑杆不该在切换时跳档。 */
  scaleRange: [0.8, 1.5],
  draw,
  mount: { dx: 0, dy: 0, scale: 1, tilt: 0 }
};
