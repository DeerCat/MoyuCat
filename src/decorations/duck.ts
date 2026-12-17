/** The first decoration: a front-facing rubber duck that perches on the crown. Drawn in the same
 *  flat style as the cat -- solid fills and one dark outline, no shading and no interior seams.
 *
 *  Everything below is authored geometry: the bill, the eyes and the wings are constants, not
 *  parameters, because a decoration is one whole model. `mount` is the factory pose that the panel
 *  overrides when the user moves the piece.
 *
 *  Duck-local space has its origin on the perch point (the belly's lowest pixel) with -y up and is
 *  symmetric about x=0. */

import { INK_OUTLINE, OUTLINE, type Decoration } from "./types";

const DUCK_BODY = "#f7cf3a";
const DUCK_BILL = "#f4a524";
const DUCK_MOUTH = "#c27a10";
const DUCK_GLINT = "rgba(255,255,255,0.92)";

/** 一体轮廓：躯干连翅膀是一条手写的闭合曲线，头是叠上去的椭圆。
 *  下缘原先由躯干和两只翅膀的椭圆求并，三条弧互相顶：中间坠到 0、±16 收回 -3.3、
 *  翅膀又各顶到 -2，读起来就是一圈波浪。每个锚点两侧的控制点都配成同一条方向，
 *  所以整条边界处处切线连续；翅膀只留下 ±29.5 那两处胯部的鼓。
 *  头仍要单独 moveTo，否则 `ellipse` 会从躯干拉一条连线过来，那条线把重叠区的绕数
 *  抵消掉，填充就会在肚子上开一个洞。头只比躯干窄一点（21 对 27），交界处不出现浅角
 *  凹口，整只才读作一只鸭而不是叠了两颗球。 */
function silhouette(ctx: CanvasRenderingContext2D) {
  ctx.beginPath();
  ctx.moveTo(0, -34);
  ctx.bezierCurveTo(13, -34, 24.6, -26, 26, -22);
  ctx.bezierCurveTo(27.4, -18, 29.5, -17, 29.5, -12);
  ctx.bezierCurveTo(29.5, -7, 22, -0.6, 16, -0.6);
  ctx.bezierCurveTo(10, -0.6, 5, 0, 0, 0);
  ctx.bezierCurveTo(-5, 0, -10, -0.6, -16, -0.6);
  ctx.bezierCurveTo(-22, -0.6, -29.5, -7, -29.5, -12);
  ctx.bezierCurveTo(-29.5, -17, -27.4, -18, -26, -22);
  ctx.bezierCurveTo(-24.6, -26, -13, -34, 0, -34);
  ctx.closePath();
  ctx.moveTo(21, -42);
  ctx.ellipse(0, -42, 21, 18, 0, 0, Math.PI * 2);
}

function draw(ctx: CanvasRenderingContext2D) {
  /* 描边加粗一倍再回填，盖掉内半边后可见宽度正好是 OUTLINE。 */
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = OUTLINE * 2;
  silhouette(ctx);
  ctx.stroke();
  ctx.fillStyle = DUCK_BODY;
  silhouette(ctx);
  ctx.fill();

  /* 正面看：上缘一条光滑的拱，下缘收平（两片嘴瓣只留很浅的起伏）。原先画反了，瓣的
     凹口顶在上缘，嘴线又贴着下缘糊成一条，整张嘴读起来是倒的。 */
  ctx.beginPath();
  ctx.moveTo(-10, -34);
  ctx.bezierCurveTo(-10, -30.4, -3, -30.4, 0, -31.6);
  ctx.bezierCurveTo(3, -30.4, 10, -30.4, 10, -34);
  ctx.bezierCurveTo(10, -39.5, -10, -39.5, -10, -34);
  ctx.closePath();
  ctx.fillStyle = DUCK_BILL;
  ctx.fill();
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = OUTLINE;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(-8, -34.5);
  ctx.quadraticCurveTo(0, -37.4, 8, -34.5);
  ctx.strokeStyle = DUCK_MOUTH;
  ctx.lineWidth = 1.3;
  ctx.stroke();

  /* 一个光源：两颗亮点都落在各自眼心的左上，偏移不跟 side 翻。原先镜像成 ±7，两点对称地
     朝鼻子撇，读起来是斗眼；猫咪的 sparkle 用的是同一个方向（engine.ts:1821）。 */
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.arc(side * 8.5, -46, 4.6, 0, Math.PI * 2);
    ctx.fillStyle = INK_OUTLINE;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(side * 8.5 - 1.3, -47.45, 1.5, 0, Math.PI * 2);
    ctx.fillStyle = DUCK_GLINT;
    ctx.fill();
  }
}

export const duck: Decoration = {
  id: "duck",
  label: "小黄鸭",
  anchor: "crown",
  layer: "over-ears",
  // 躯干最宽 ±29.5（胯部）、头顶 -60、肚底 0。
  ink: { x0: -29.5, y0: -60, x1: 29.5, y1: 0 },
  draw,
  mount: { dx: 0, dy: 2, scale: 0.62, tilt: 0 }
};
