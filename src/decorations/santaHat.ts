/** 圣诞帽：和鸭子同挂 crown 锚点、同走 over-ears 层，所以它和鸭子在面板里共用「头顶」这一行，
 *  选中哪件就穿哪件，互斥。出厂不装（DEFAULT_EQUIPPED 为空），用户在面板里选过才有。
 *
 *  ── 几何来源 ──
 * 不是凭空画的，也不是从外网矢量稿抄的：**几何按实测标定，路径对应经典模式的
 * `drawSantaHat2D`**，是经典模式下猫戴的那顶。
 * 原坐标照搬，上屏 scale 从 0.94 调到 0.84，抵掉两边猫头宽度的差异。
 *
 *  KuroCat — MIT License, Copyright (c) 2026 KuroCat Contributors
 *  https://github.com/qianyiai/kurocat
 *  MIT 要求：凡使用或实质复制该软件的副本，须保留上述版权声明与许可声明。
 *
 *  ── 耷拉感是怎么来的 ──
 *  帽冠是**一条闭合路径**，右下角有个大开口：从顶点 (15,-36) 向右下甩到尖端 (33,-13)，
 *  再折回内顶点 (17,-16)，然后下到帽口右端 (24,-1)。于是帽尖下方那一整块（x 17..33,
 *  y -16..-1）是**空的**，绒球垂在开口外侧。
 *
 *  这一点之前走过弯路：我先试过把帽尖画成"和帽身分离的一条带子"，那道缝窄而长，看着像
 * 划痕/画漏了；后来改成折痕阴影，又丢了体积。做法是**大开口**——开口够大，
 *  才读作"帽尖垂下来、后面是空的"，而不是一道划痕。
 *
 * 这块缺口**透的是背景**（不是猫头顶，帽子画在头顶之上、尖端甩到轮廓外）。 在深色
 *  底上读作阴影，浅底上就是一块浅色。试过填暗红当"内衬"，被否掉：填了色反而像贴上去的补丁。
 * 现在的做法是让内顶点比 (13,-18) 靠右上，把开口收小，透出来的面积不抢眼即可。
 *
 *  ── 帽沿 ──
 *  上下都鼓的胶囊形（x ±29、y -11..7.5），不是"上缘贴帽冠、下缘平"的布带。帽沿底 ±27、
 *  帽冠底 ±24，只宽出 6%——之前按外网剪影稿做到 33%，反而像帽檐而不是毛边。
 *
 *  ── 风格：刻意不照抄的地方 ──
 * 经典那顶用了三段渐变（帽冠线性、帽沿线性、绒球径向）和彩色描边（帽冠 #5c0a16 暗红、
 *  帽沿 #8b7f8c 灰紫）。MoyuCat 的猫是平涂 + 统一黑描边，照搬会让帽子跟猫脱节。
 *  所以形状全照，上色维持平涂双色分面、描边维持 INK_OUTLINE。毛皮同样不做锯齿波浪——
 *  1.6 单位描边会把小起伏糊成黑块，改用帽沿内部的浅灰短弧表达。
 *
 *  hat-local 空间：原点在帽沿纵向中心、落在头顶墨面上，-y 向上，x 向右。 */

import { INK_OUTLINE, OUTLINE, type Decoration } from "./types";

const HAT_RED_LIT = "#e34a4a";
const HAT_RED_SHADE = "#c02a2a";
const HAT_TRIM = "#f7f3ea";
const HAT_TRIM_SHADE = "#dcd5c6";
/* 绒球比帽沿深一档：纯白会在白背景上和身后的缺口糊成一片。 */
const POMPOM_FILL = "#ece4d6";

/** 帽沿的胶囊形范围，两侧再各鼓 2（±27 / -11..7.5）。 */
const BRIM_HALF = 27;
const BRIM_TOP = -10;
const BRIM_BOTTOM = 7.5;

/** 帽冠：闭合路径，原样搬。
 *
 * (13,-18) 那个内顶点是个约 90° 的折角，这里刻意保留锐角——描边在这里描出帽尖
 *  折回来的那个尖，是帽子"软塌"的关键。注意**不能**把它做成 180° 折返：折返尖角会让
 *  canvas 填充沿尖角漏一道细浅色缝（看起来像划痕），这是之前踩过的坑。 */
function crown(ctx: CanvasRenderingContext2D) {
  ctx.beginPath();
  ctx.moveTo(-24, -1);
  /* 左缘一路收到顶点： 原值，没有外鼓。加个外鼓立刻从锥形变圆顶。 */
  ctx.bezierCurveTo(-22, -26, -4, -44, 15, -36);
  /* 帽尖外侧边：从顶点向右下甩出去。尖端略收（36 → 33），
     因为 MoyuCat 猫头窄，长出来的部分会甩出头外。 */
  ctx.bezierCurveTo(27, -31, 32, -22, 33, -13);
  /* 尖端内侧边折回内顶点。内顶点比 (13,-18) 往右上挪了一格：
     这块缺口是透背景的，收小一点，透出来的面积才不至于抢眼。 */
  ctx.bezierCurveTo(25, -15, 21, -20, 17, -16);
  /* 开口内缘下到帽口右端。 */
  ctx.bezierCurveTo(18, -11, 22, -5, 24, -1);
  ctx.closePath();
}

/** 受光面：盖住帽冠左侧一条带子，分界线从顶点弯回帽口。 */
function litFace(ctx: CanvasRenderingContext2D) {
  ctx.beginPath();
  ctx.moveTo(-24, -1);
  ctx.bezierCurveTo(-22, -26, -4, -44, 15, -36);
  ctx.bezierCurveTo(9, -31, 0, -24, -6, -14);
  ctx.bezierCurveTo(-11, -8, -13, -4, -14, -1);
  ctx.closePath();
}

/** 折痕：落在开口内缘的一道暗色弧，交代布是从这里折下去的。
 * **必须半透明**： 原版用 rgba(92,10,22,0.34)，是"阴影"；我先写成不透明 #a81e1e，
 *  在 5 倍放大下变成一根硬棍子横在缺口中。 */
function flopFold(ctx: CanvasRenderingContext2D) {
  ctx.beginPath();
  ctx.moveTo(9, -23);
  ctx.quadraticCurveTo(16, -21, 20, -15);
  ctx.strokeStyle = "rgba(92, 10, 22, 0.38)";
  ctx.lineWidth = 1.6;
  ctx.stroke();
}

/** 帽冠左上方的暖色高光：一条贴着左缘的浅粉弧，交代绒布是软的、有厚度的。
 * 原值 rgba(255,196,204,0.38) —— 不是渐变，半透明叠一层就够，仍是平涂体系。 */
function capHighlight(ctx: CanvasRenderingContext2D) {
  ctx.beginPath();
  ctx.moveTo(-15, -13);
  ctx.quadraticCurveTo(-8, -31, 8, -32);
  ctx.strokeStyle = "rgba(255, 196, 204, 0.42)";
  ctx.lineWidth = 2.4;
  ctx.stroke();
}

/** 帽沿上缘的白色高光：绒面受光的那道亮边，是这顶帽子"看起来是毛"的主要来源之一。 */
function brimHighlight(ctx: CanvasRenderingContext2D) {
  ctx.beginPath();
  ctx.moveTo(-20, -5.5);
  ctx.quadraticCurveTo(0, -8, 20, -5.5);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.9)";
  ctx.lineWidth = 1.8;
  ctx.stroke();
}

/** 帽沿：上下都鼓的胶囊形， 原值。上缘中间顶到 -9.5，把帽冠底部包进去。 */
function brim(ctx: CanvasRenderingContext2D) {
  ctx.beginPath();
  ctx.moveTo(-BRIM_HALF, -2);
  ctx.bezierCurveTo(-29, BRIM_TOP, -16, -11, 0, -9.5);
  ctx.bezierCurveTo(16, -11, 29, BRIM_TOP, BRIM_HALF, -2);
  ctx.bezierCurveTo(29, 5.5, 16, BRIM_BOTTOM, 0, 6.2);
  ctx.bezierCurveTo(-16, BRIM_BOTTOM, -29, 5.5, -BRIM_HALF, -2);
  ctx.closePath();
}

/** 帽沿下半的暗面：下缘内侧一条灰月牙，替代 垂直渐变。 */
function brimShade(ctx: CanvasRenderingContext2D) {
  ctx.beginPath();
  ctx.moveTo(-22, 2);
  ctx.quadraticCurveTo(0, 6, 22, 2);
  ctx.quadraticCurveTo(0, 2.5, -22, 2);
  ctx.closePath();
}

/** 帽沿内部的绒毛：三道浅灰短弧，暗示毛分绺。不碰轮廓，所以不吃描边、不会糊成黑块。 */
function brimFluff(ctx: CanvasRenderingContext2D) {
  ctx.beginPath();
  for (const cx of [-15, 0, 15]) {
    ctx.moveTo(cx - 4.5, -4);
    ctx.quadraticCurveTo(cx, -0.5, cx + 4.5, -4);
  }
  ctx.strokeStyle = HAT_TRIM_SHADE;
  ctx.lineWidth = 2;
  ctx.stroke();
}

/** 绒球：实心圆 + 底部一道浅灰月牙，取 r=8.2 圆球。
 *  试过 10 瓣花瓣，但在 0.84 缩放下每瓣只剩两三个像素，读成一圈小齿轮——绒面靠"圆 + 暗面"
 *  表达就够，花瓣只在大尺寸下才成立。颜色比帽沿深一档：纯白会和身后的背景糊成一片。 */
function pompom(ctx: CanvasRenderingContext2D) {
  ctx.beginPath();
  ctx.arc(35.5, -10.5, 8.2, 0, Math.PI * 2);
}

/** 绒球的暗面：下半圈一道灰，给球体一点体积。 */
function pompomShade(ctx: CanvasRenderingContext2D) {
  ctx.beginPath();
  ctx.arc(35.5, -10.5, 6.1, 0.35, Math.PI - 0.35);
  ctx.strokeStyle = HAT_TRIM_SHADE;
  ctx.lineWidth = 2.2;
  ctx.stroke();
}

function draw(ctx: CanvasRenderingContext2D) {
  ctx.lineWidth = OUTLINE;
  ctx.strokeStyle = INK_OUTLINE;

  /* 帽冠先画并描完整闭合轮廓，底边那条线接下来被白帽沿整个盖住。 */
  crown(ctx);
  ctx.fillStyle = HAT_RED_SHADE;
  ctx.fill();
  litFace(ctx);
  ctx.fillStyle = HAT_RED_LIT;
  ctx.fill();
  crown(ctx);
  ctx.stroke();
  flopFold(ctx);
  capHighlight(ctx);

  /* 帽沿压上去，盖掉帽冠底边，形成"帽冠从毛边里长出来"的交叠。 */
  brim(ctx);
  ctx.fillStyle = HAT_TRIM;
  ctx.fill();
  brimShade(ctx);
  ctx.fillStyle = HAT_TRIM_SHADE;
  ctx.fill();
  brim(ctx);
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = OUTLINE;
  ctx.stroke();
  brimFluff(ctx);
  brimHighlight(ctx);

  /* 绒球最后画，盖住帽尖的描边。先填、再描外圆，最后补内部灰弧——
     顺序反了的话 stroke 描的是那条灰弧，绒球就没有外轮廓了。 */
  pompom(ctx);
  ctx.fillStyle = POMPOM_FILL;
  ctx.fill();
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = OUTLINE;
  ctx.stroke();
  pompomShade(ctx);
}

export const santaHat: Decoration = {
  id: "santaHat",
  label: "圣诞帽",
  anchor: "crown",
  layer: "over-ears",
  // 帽沿左右 ±29、帽冠顶 -44、绒球最右 45、帽沿底 +7.5。
  ink: { x0: -30, y0: -45, x1: 45, y1: 9 },
  draw,
  /* 经典模式上屏用 0.94，这里 0.84：MoyuCat 的猫头更窄，照搬会让绒球甩到头轮廓外、
     缺口透出桌面。dx 略左移，把绒球收回头的右缘附近。
     dy 是为了让胶囊形帽沿的中心（局部 y≈-1.6）落到头顶墨面上。 */
  mount: { dx: -1, dy: 1, scale: 0.84, tilt: 0 }
};
