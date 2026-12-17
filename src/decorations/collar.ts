/** 铃铛项圈：第一件挂 `neck` 锚点的装饰。
 *
 *  ── 为什么是它 ──
 *  猫的标配，一眼读得懂，形状也最省：一条裹颈的带 + 一颗铃铛。`neck` 这个锚点此前没人用过，
 *  拿它把这条链路先跑通，后面的围巾、领结都是同一个框。
 *
 *  ── 锚点给的坐标系 ──
 *  `spineFrame(0.40)`：原点是脊柱 t=0.40 处（stage 约 (196, 173)），帧角 = 脊柱切线 − 90°，
 *  静息时切线朝下、所以帧角是 0，局部 **−y 朝体外（上）**、x 沿体宽。脖子是整只猫最窄的腰：
 *  实测 stage y=170~172 那一行剪影 x 144..247，半宽 51.5，所以带子取 ±52 —— 只多出 0.5，
 *  读作「带子绕到身后去了」，再宽就成了贴在身上的方条。
 *
 *  ── 带子为什么中间往下坠 ──
 *  正面看一条绕在圆柱上的带子，两端往身后去、中间离眼睛最近，所以中段在屏幕上是**低**的。
 *  画成一条平直的长条会读成贴纸。现在坠 6.5：带子细到 4.3 之后，3.2 的下坠量在 104 宽的
 *  长条上几乎看不出来，读成一条直横线 —— 带子越细越要靠这个下坠撑住「绕颈」的读法，
 *  它不是随厚度等比缩的量。
 *
 *  ── 铃铛 ──
 *  金色。红带 + 金铃是这套平涂里唯一不靠渐变也能立住的配色；换成银铃在黑毛上只剩一圈灰。
 *  铃铛挂在带子下沿正中，随呼吸慢摆、敲键时被震一下、身体横向甩动时按惯性反向荡开
 *  （`bellSwing`）—— 这是整套装饰里第一件会动的东西，也是它比静态挂件更像「在陪你打字」的原因。
 *
 *  collar-local：原点在颈点，−y 朝体外，x 沿体宽，对称于 x=0。 */

import { INK_OUTLINE, OUTLINE, type DecoState, type Decoration } from "./types";

const COLLAR = "#c8443c";
const BELL = "#f2c14e";
/** 赤道箍比铃身亮一档：箍是凸起，迎光。 */
const BELL_TOP = "#f8d97a";
const GLINT = "rgba(255,255,255,0.72)";

/** 带子半宽（实测剪影半宽 51.5，多 0.5 让它绕到身后）。 */
const HW = 52;
/** 上缘 y。带子从 −4 到 +0.3，中段再坠 6.5。厚度 4.3：11 读成宽腰带、8.5 偏重、7 不够、
 *  5.5 还不够，4.3 才是细项圈（带高 / 颈宽 ≈ 0.041）。
 *  −4 而不是 −7：−7 时上缘紧贴下巴，猫一歪身带子端点就蹭到脸上。
 *  SAG 6.5 是**加大**过的：3.2 的时候在 104 宽的带子上几乎看不出弯，读成一条直横线。
 *  绕脖子的带子正面看中段明显低 —— 这个下坠量是它不像贴纸的唯一线索，宁可给大。 */
const TOP = -4;
const TH = 4.3;
const SAG = 6.5;
/** 铃铛吊点：带子下沿正中。 */
const HANG = TOP + SAG + TH;

function band(ctx: CanvasRenderingContext2D) {
  /* 二次曲线的中点下垂量 = 控制点偏移的一半，所以控制点取 2×SAG 才让中段坠 SAG。 */
  const ctrl = TOP + SAG * 2;
  ctx.beginPath();
  ctx.moveTo(-HW, TOP);
  ctx.quadraticCurveTo(0, ctrl, HW, TOP);
  ctx.lineTo(HW, TOP + TH);
  ctx.quadraticCurveTo(0, ctrl + TH, -HW, TOP + TH);
  ctx.closePath();
}

/** 吊环：**一个**环。参考图上是两个环串着，但那是实物照片、铃铛直径 40 多像素；我们这颗
 *  铃身才 14.4 单位，两个环的墨边会互相吃掉，糊成一个黑疙瘩（试过：环距 4.6、墨线 4.2，
 *  两圈直接并成一块）。缩到一环，环距留给铃身，才读得清。
 *
 *  环的描边是「先墨粗描、再金细描」：可见金线 = 1.6，两侧各留 0.65 个单位墨。 */
const RING_R = 2.9;
const RING_Y = HANG + 1.9;

function ringAt(ctx: CanvasRenderingContext2D) {
  ctx.beginPath();
  ctx.arc(0, RING_Y, RING_R, 0, Math.PI * 2);
}

/** 铃身：正圆。参考图里就是一颗球，不是钟 —— 钟形下半收窄，读起来像小袋子。
 *  真正让它读成铃的是下面那道赤道箍和底缘的开口。
 *  直径 14.4：17 挂上去还是压过锁骨，比铃铛该有的分量重。 */
const BELL_R = 7.2;
const BELL_Y = HANG + 11.2;

function bellBody(ctx: CanvasRenderingContext2D) {
  ctx.beginPath();
  ctx.arc(0, BELL_Y, BELL_R, 0, Math.PI * 2);
}

/** 赤道箍：压在铃身的**水平中心**，两端各鼓出一个圆头。
 *
 *  两端必须是凸起，不能平切。实物上箍是套在球上的一圈金属，正面看两端会从球侧面探出来；
 *  两端是两条竖直线时读起来是「贴在球上的一条胶带」，加了凸起才读作「箍」。
 *  凸起外缘 = BAND_CAP_X + BAND_CAP_R = 8.45，比铃身 R=7.2 凸出 1.25。
 *
 *  凸起自己要有墨线：整条路径一次描边就够（墨线绕外轮廓走，端头自然被包住），
 *  单独给端头描一道反而会多出一条弧线，读成两颗铆钉。 */
const BAND_HALF = 1.3;
const BAND_CAP_R = 1.55;
const BAND_CAP_X = BELL_R - 0.3;

function bellBand(ctx: CanvasRenderingContext2D) {
  const y = BELL_Y;
  /* 上下缘中段外拱 0.8：箍贴的是球面，缘画成直线就成了胶带。 */
  const arch = 0.8;
  /* 带缘与端头圆的交点：交点距圆心 √(1.55²−1.3²)=0.844、角度 ±0.994 rad。
     用算出来的值而不是写死，改任一半径时交点不会脱开。 */
  const cut = Math.sqrt(BAND_CAP_R * BAND_CAP_R - BAND_HALF * BAND_HALF);
  const ang = Math.atan2(BAND_HALF, cut);
  ctx.beginPath();
  ctx.moveTo(-BAND_CAP_X - cut, y - BAND_HALF);
  ctx.quadraticCurveTo(0, y - BAND_HALF - arch, BAND_CAP_X + cut, y - BAND_HALF);
  ctx.arc(BAND_CAP_X, y, BAND_CAP_R, -ang, ang);
  ctx.quadraticCurveTo(0, y + BAND_HALF + arch, -BAND_CAP_X - cut, y + BAND_HALF);
  ctx.arc(-BAND_CAP_X, y, BAND_CAP_R, Math.PI - ang, Math.PI + ang);
  ctx.closePath();
}

/** 开口：一条从底缘切进去的竖缝 + 顶端一个圆孔。
 *
 *  **不是画在铃身上的钥匙孔**。第一版画成闭合的钥匙孔形状，读起来是「铃上贴了个黑色标记」；
 *  参考图里那道缝是**贯通的** —— 它切穿底缘，底缘的墨线在那里断开，才读作「这里被掏空了」。
 *  做法：把缝裁在铃身圆里再填，填色正好盖掉底缘那一小段描边。
 *
 *  为什么不用 destination-out 真挖洞：这是同一张画布，挖掉的是**猫的身体**，桌宠窗口是透明的，
 *  挖穿之后那块会直接漏出桌面。 */
function opening(ctx: CanvasRenderingContext2D) {
  /* 孔顶贴住箍的下缘墨线：箍中段下缘 = BELL_Y+1.3+0.8（外拱）= 2.1，加半条墨线 0.4 → 2.5，
     孔顶 = holeY − 1.8 = 2.5。箍上移到水平中心后这里要跟着抬，否则会空出一道金缝。
     孔 1.8 对缝 1.3：铃身缩到 14.4 后下半只剩 5.1 的高度，孔再大缝就没了。 */
  const holeY = BELL_Y + 4.3;
  ctx.beginPath();
  ctx.arc(0, holeY, 1.8, 0, Math.PI * 2);
  /* 下沿多画 3 个单位，靠铃身 clip 切平 —— 这样缝的末端正好落在圆边上，不留一条金边。 */
  ctx.rect(-0.65, holeY, 1.3, BELL_Y + BELL_R + 3 - holeY);
  ctx.fill();
}

/** 摆动角（弧度）。三个源：
 *  · 常驻慢摆（跟着呼吸走，幅度小到只是「不僵」）
 *  · 敲键那一下的衰减振荡（`lastKeyAt`）
 *  · 身体横向甩动的惯性（`sway`）—— 铃铛挂在脖子上，身体往右加速，铃铛因为惯性往左荡。
 *    用速度而不是位移：静止时铃铛必须垂着，只有动起来才该晃。
 *
 *  按键用 `lastKeyAt` 而不是引擎里的能量值：挂件只需要知道「刚刚有人敲了一下」，
 *  能量是猫自己的事。`now` 在标定页是 0 起步的，静止帧上就停在初相位，不会乱跳。 */
function bellSwing(state?: DecoState): number {
  if (!state) return 0;
  let a = Math.sin(state.now / 1450) * 0.05;
  const since = state.now - state.lastKeyAt;
  if (since >= 0 && since < 1400) {
    /* 62 ms 一个来回 ≈ 16 Hz 的抖动，260 ms 衰减到 1/e。幅度 0.16 rad ≈ 9°，
       挂 18 单位长的铃铛末端只走 3 px —— 再多就像被风扇吹。 */
    a += Math.sin(since / 62) * Math.exp(-since / 260) * 0.16;
  }
  /* clamp 到 ±1.5：leanSpring 在急甩时速度能上到 3 以上，不夹住铃铛会直接甩到横。 */
  a -= Math.max(-1.5, Math.min(1.5, state.sway)) * 0.1;
  return a;
}

function draw(ctx: CanvasRenderingContext2D, state?: DecoState) {
  /* 带子：先描一圈再回填，描边被填掉内半边，可见宽度正好是 lineWidth/2。
     这里描边走 2.0（可见 1.0）而不是 OUTLINE*2 的 1.3：带子只有 4.3 高，1.3 的线上下各吃
     一道就剩 1.7 的红色，整条会读成「两道黑线夹一条细缝」。 */
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = 2;
  band(ctx);
  ctx.stroke();
  ctx.fillStyle = COLLAR;
  band(ctx);
  ctx.fill();

  /* 铃铛整组绕吊点转，环跟着一起摆 —— 只转铃身会让环和铃错开，读成两件东西。 */
  ctx.save();
  ctx.translate(0, HANG);
  ctx.rotate(bellSwing(state));
  ctx.translate(0, -HANG);

  /* 吊环：先墨后金，金线两侧各留 0.65 个单位墨。 */
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = 2.9;
  ringAt(ctx);
  ctx.stroke();
  ctx.strokeStyle = BELL;
  ctx.lineWidth = 1.6;
  ringAt(ctx);
  ctx.stroke();

  /* 铃身：描边加粗一倍再回填，可见宽度正好是 OUTLINE。 */
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = OUTLINE * 2;
  bellBody(ctx);
  ctx.stroke();
  ctx.fillStyle = BELL;
  bellBody(ctx);
  ctx.fill();

  /* 赤道箍：比铃身亮一档。箍是凸起，凸起迎光；用暗色会读成铃身被切开一条缝。
     描边走 1.6（可见 0.8）而不是和铃身一样的 1.3：箍全高才 2.6，1.3 的线上下各吃一道，
     中间只剩 0 亮色，整条就成了一道黑边。凸起端头的墨线靠这 0.8 也够读。 */
  ctx.strokeStyle = INK_OUTLINE;
  ctx.lineWidth = 1.6;
  bellBand(ctx);
  ctx.stroke();
  ctx.fillStyle = BELL_TOP;
  bellBand(ctx);
  ctx.fill();

  /* 开口压在箍下方：孔的上缘顶到箍的下缘 —— 参考图就是这样，留空隙会读成两个洞。
     裁在铃身里，是为了让缝切穿底缘、把那段墨线盖掉。 */
  ctx.save();
  bellBody(ctx);
  ctx.clip();
  ctx.fillStyle = INK_OUTLINE;
  opening(ctx);
  ctx.restore();

  /* 一个光源：高光落在左上方，和鸭子、眼镜的方向一致，不按 side 镜像。 */
  ctx.beginPath();
  ctx.arc(0, BELL_Y, BELL_R - 2.5, Math.PI * 1.06, Math.PI * 1.42);
  ctx.strokeStyle = GLINT;
  ctx.lineWidth = 2;
  ctx.lineCap = "round";
  ctx.stroke();

  ctx.restore();
}

export const collar: Decoration = {
  id: "collar",
  label: "铃铛项圈",
  anchor: "neck",
  layer: "over-ears",
  /* 带子 ±52、上缘 −4；环底 HANG+4.8；铃身底 BELL_Y+BELL_R = HANG+18.4 = 25.2。 */
  ink: { x0: -53, y0: -5, x1: 53, y1: 27 },
  /* 帧旋转打折：带子 ±52 宽，跟着脊柱切线整圈转会两端戳脸。项圈是绕颈的闭合环，
     正面投影始终接近水平，所以只跟 45%。 */
  frameTiltDamp: 0.45,
  /* 出厂就是上屏尺寸，不缩。面板的默认上限 0.9 会把 100% 夹到 90%，所以这一件自己声明范围：
     脖子这一圈本来就该能放大到夸张（猫戴大铃铛），也能收到只露一条边。 */
  scaleRange: [0.6, 1.3],
  draw,
  mount: { dx: 0, dy: 0, scale: 1, tilt: 0 }
};
