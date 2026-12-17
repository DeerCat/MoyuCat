import { BOARD_ROWS, BOARD_UNITS, KEYS, KEY_BY_VK, type KeySpec } from "./keyboard";
import { PET_PARAMS, resolveEar, type EarParams, type ShapeParams } from "./petParams";
import { PHONE, drawPhone as paintPhone, phonePoint, phoneSlide } from "./phone";
import type { AnchorFrame, AnchorName, DecoState, Layer } from "./decorations/types";

/** Where the head sits this frame. A blaze spans the skull *and* the chest, so half of it has to
 *  ride head rotation and half must not: one closed path cannot carry two transforms, but it can
 *  carry one transform per point, applied while the path is being built. This is what the tracer
 *  gets instead of a ctx transform. */
interface BlazeHead {
  x: number;
  y: number;
  angle: number;
  /** 脸群自己的水平视差（head 局部 x，`faceTurnX * PARALLAX_FACE`）。脸不是一块板：眼睛、
   *  鼻子、胡须整体随视线在颅骨上滑最多 4 px，耳朵只跟 0.18。长在脸上的花纹必须走同一个
   *  数，否则猫看向一侧时花纹留在原地，读起来就是"贴在后层的一张纸"，而脸在它上面飘。 */
  faceShiftX: number;
}

/** Where the torso actually is this frame. A body marking laid out in fixed stage coordinates
 *  comes unstuck the moment the spine bends: the cat leans, the belly swells on a breath, the
 *  head sinks -- and the patch stays bolted to the screen. Asking the rig for a point on the
 *  spine (`at`) and a half-width (`hw`) lets a marking ride the body it belongs to. */
export interface BodyRig {
  /** Spine point at `t`, stage px. 0.12 is the crown, 0.40 the neck, 1.0 the hips. */
  at: (t: number) => Point;
  /** Half-width of the torso at `t`, after every contour knob and the drowsy belly swell. */
  hw: (t: number) => number;
}
/** The head-and-chest marking as ONE closed path, traced in stage px: right face, right chest,
 *  left chest, left face. Four cubics meeting at a point on the sternum, so there is no closing
 *  segment and therefore no seam, no AA line and no corner to notice. */
type BlazePath = (ctx: CanvasRenderingContext2D, rig: BodyRig, head: BlazeHead) => void;

/** Width of the silhouette ink, shared by every coat -- including the one that overrides its colour.
 *  `fillInked` / `strokeInked` stroke at 2×width under a clip of the shape, so this is the part of
 *  The stroke that lands *inside* The silhouette; the cat never grows past its own path. */
const CONTOUR = 1.3;

/** The second colour of a two-tone coat. the cats are solid; a cow cat is the one pattern
 *  The flat language can carry without a gradient, because a patch is just a second flat fill. */
export interface CoatPattern {
  color: string;
  /** The skull-and-chest marking: one closed path in stage px, traced by the pattern itself. */
  blaze: BlazePath;
  /** Ears painted solid in the patch colour; the rest keep the base coat. */
  ear: { L: boolean; R: boolean };
  /** Distal fraction of the tail that carries the patch colour, 0 keeps it plain. */
  tail: number;
  /** The crease tone *inside* a patch. A crease is a pale line on #141314 and a dark one on
   *  #f7f3ea; on a two-tone coat both are on screen at once, so the pattern carries its own. */
  crease: [number, number, number];
  /** Hind paws painted in the patch colour. A tuxedo's white gloves sit on the silhouette, outside
   *  The body path the painter clips to, so `body` cannot reach them. */
  paw?: boolean;
}

/** Everything below the Skin block is measured off the 2D renderer:
 *  its 420x440 stage numbers, its spine slices, its peripheral colour table. */
export interface Skin {
  /** Shown on the panel's coat pill. */
  label: string;
  furColor: string;
  eyeColor: string;
  pupilColor: string;
  whiskerColor: string;
  accentColor: string;
  /** Base RGB of every crease, limb-separation and toe line. Pale lines on a dark coat, dark lines
   *  on a pale one: the same geometry cannot be both, and #141314 and #f7f3ea need opposite signs. */
  crease: [number, number, number];
  /** Nose plate and mouth line. Only the cow sets it: a tuxedo's muzzle is white, so a pink plate
   *  and a dark omega are the one place on that cat where a colour other than black/white/lime
   *  earns its keep. On a dark coat there is nothing to put them on -- the plate can only be a value
   *  step off the fur and the mouth a grey line floating in the dark -- so `black` and `star` leave
   *  The field out entirely and `drawMuzzle` returns on the first line. `fill` is the plate, `ink`
   *  outlines it and draws the mouth. */
  nose?: { fill: string; ink: string };
  /** 耳廓内的淡色，平涂叠层、不描边。只有浅色毛需要：深毛上任何半透明色都读成一块脏斑，
   *  白毛上粉红透出来才是耳壳里那层皮肤。形状是**与耳廓同向、向内缩一圈的直边圆角三角**
   *  （像吉他拨片）：三条边直、三个角用 quadratic 圆过去，不留尖点也不内凹。不是两头尖的
   *  叶片，也不是只有顶被削平。参数都是相对耳朵几何的比例，所以折耳 / 飞机耳时它跟着
   *  一起变形，不另写一套路径。
   *  点是沿耳廓自己的几何插出来的：`q(u,v)` 先在底弦上取 u，再朝耳尖收 v，所以底边永远
   *  平行于底弦、两腰永远朝耳尖汇聚 —— 用「底弦中点 → 耳尖」当纵轴会歪，因为底弦与耳轴
   *  并不垂直（约 104°）。`base`/`rise` 是底边和顶点的 v，`inset` 是底角从耳廓边往里收的
   *  u。`round` 是三处圆角的切点比例（占各边长度）；`bulge` 是三条边**在屏幕空间**朝外法向
   *  鼓出的量（同单位），白猫定稿取 0 —— 即直边。若将来真要外鼓：外法向取「边中点 − 三角
   *  重心」，必须在屏幕空间算，q 是双线性的，在 (u,v) 里画直线投到屏幕上会因 (1-v) 收缩
   *  而内凹。淡靠 alpha，不靠描边或渐变 --
   *  平涂 + 半透明叠层是这套渲染唯一允许的质感手段。 */
  earInner?: { fill: string; base: number; rise: number; inset: number; bulge: number; round: number };
  pattern?: CoatPattern;
  /** Silhouette ink. Derived by the table's tail as `{ color: furColor, width: CONTOUR }` unless a
   *  skin writes its own, so dark coats obey one rule. Ink in the fur's own colour is invisible on
   *  The dark half and only shows where the second colour meets the wallpaper -- which is the one
   *  edge that needs it. On a *dark* coat it must NOT be a decorative grey: `fillInked` and
   *  `strokeInked` paint it on every edge they touch, and anything lighter than the coat reads as a
   *  rim. A pale coat is the exception that proves the rule -- there the wallpaper and the desk props
   *  are both light, so the ink has to be the dark one; see `WHITE_CAT`. */
  outline?: { color: string; width: number };
  /** Ink for forelimbs and front paws only, overriding `outline` at those `fillInked` calls.
   *  Dark coats leave it unset: their ink is the fur colour, so a limb edge drawn over the black
   *  torso is invisible either way. On a pale coat the silhouette ink has to be dark enough to
   *  hold against an unknown wallpaper, but that same grey on a limb *inside* The body reads as a
   *  drawn-in outline -- much heavier than the crease lines that actually describe the leg. */
  limbInk?: { color: string; width: number };
}

export const BLACK_CAT: Skin = {
  label: "纯黑",
  furColor: "#141314",
  eyeColor: "#d4f044",
  pupilColor: "#0e0e10",
  /* Mid grey, not the pale tone the black cat wears: this cat's whiskers start on black and run
     out across white, so they have to hold on both. */
  whiskerColor: "rgba(128, 132, 140, 0.62)",
  accentColor: "#d2f244",
  crease: [210, 212, 216]
  /* No `nose`: a black cat's muzzle is fur. The plate could only ever be a value step off #141314,
     and every step that read at all read as a silver medallion stuck on the face; the mouth line
     fared worse, a grey omega floating in the middle of a featureless dark head. Leave both out and
     the eyes carry the face, which is how the black cat is drawn too. */
};

/* ------------------------------------------------------------------ 奶牛猫 -- */

/** A tuxedo's white, skull and chest, as *one closed path*: four cubics meeting at a point on the
 *  sternum. No closing segment, therefore no seam, no AA line and no corner.
 *
 *  Why one path and not "a white plate plus a black bib laid over it": the two are the same
 *  picture, not the same pixels. Two fills that end on the same row blend their antialiasing into a
 *  2 px grey line across the chest, and two fills that meet anywhere at all need each other's edges
 *  to land on the same pixel -- a tolerance, not a shape. One fill has one edge, and it is the
 *  marking's own. That is what removes the "extra closing line" completely.
 *
 *  The four cubics are the four sides of a kite, which is what a tuxedo's white actually is: an
 *  apex at the crown, two corners on the cheekbones (out on the contour, where the black is zero),
 *  and a point on the sternum between the forepaws. Its sides bow *inward* -- the cheek flares out
 *  fast, then the chest pulls in and runs almost straight down -- which is why the silhouette reads
 *  as four-pointed rather than as a bib.
 *
 *  Measured, not guessed. The visible white edge changes x-direction exactly once, at stage 168
 *  (196 -> 246.5 opening, then 246.5 -> 196 narrowing), and a cubic has exactly one turning point,
 *  so each side needs one curve and no more. Least squares against 233 sampled edge points: 1.4 px
 *  mean, 5.7 px max, the worst case being the last 6 px of the sternum point where the white goes
 *  from 22 px wide to zero.
 *
 *  Two coordinate spaces in one path, per point. The skull's points go through the head transform,
 *  so the blaze rides head rotation and its edge still crosses the iris mid-eye; the chest's points
 *  are placed on the spine, so breathing, leaning and the drowsy sink move the bib and not the
 *  skull. The join lives inside the right-chest cubic: a curve, not a seam, carries the
 *  transition, and nothing about it can show as an edge. */
function tuxBlaze(ctx: CanvasRenderingContext2D, rig: BodyRig, head: BlazeHead) {
  const cos = Math.cos(head.angle);
  const sin = Math.sin(head.angle);
  /* head-local -> stage, by point. The apex and the two cheek corners are the only skull points
     the path needs; every other point below is on the spine. */
  const skull = (lx: number, ly: number): [number, number] => [
    head.x + lx * cos - ly * sin,
    head.y + lx * sin + ly * cos
  ];
  /* Spine point at `t`, pushed `share` half-widths to one side: the marking's own coordinates, so
     it follows every knob the body has -- lean moves x, breath moves hw, the drowsy swell moves
     both, and the bib bends with the cat instead of staying bolted to the screen. */
  const spine = (t: number, share: number, side: 1 | -1): [number, number] => {
    const p = rig.at(t);
    return [p.x + side * share * rig.hw(t), p.y];
  };
  /* Fitted to the current edge, so these are the shape and not a tuning budget. The first chest
     control sits *past* The midline (share -0.20): that is the inward bow of the kite's lower side,
     and the reason the flank runs straight down instead of flaring. */
  const C1: [number, number] = [0.5853, -0.2044];
  const C2: [number, number] = [0.7930, 0.5289];

  const apex = skull(0, -26);
  ctx.beginPath();
  ctx.moveTo(apex[0], apex[1]);
  /* Right face, crown to cheekbone. One cubic: it passes the iris at x ~14 (just inside its top, so
     only a sliver of the eye is white) and holds 45 degrees at the apex, which is what makes the
     blaze a point rather than a dome. */
  const fr = skull(55.4, 29.7);
  const fc1 = skull(16, 2);
  const fc2 = skull(42, 25);
  ctx.bezierCurveTo(fc1[0], fc1[1], fc2[0], fc2[1], fr[0], fr[1]);
  /* Right chest, cheek to the sternum point. Leaves the contour just under the cheekbone (the
     crossing is stage ~168), so the black on the cheek narrows to nothing on a diagonal and stops
     where the contour cuts it -- no cut edge to see, only the silhouette. */
  const c1r = spine(C1[0], C1[1], 1);
  const c2r = spine(C2[0], C2[1], 1);
  const tip = spine(1, 0, 1);
  ctx.bezierCurveTo(c1r[0], c1r[1], c2r[0], c2r[1], tip[0], tip[1]);
  /* Left chest, bottom-up: the same two controls, mirrored, ending on the left cheekbone. The two
     chest cubics meet at exactly one point, so the sternum is a point and not a hem. */
  const c2l = spine(C2[0], C2[1], -1);
  const c1l = spine(C1[0], C1[1], -1);
  const fl = skull(-55.4, 29.7);
  ctx.bezierCurveTo(c2l[0], c2l[1], c1l[0], c1l[1], fl[0], fl[1]);
  /* Left face, cheek to crown: the mirror of the right one, closing on the apex itself. */
  const g1 = skull(-42, 25);
  const g2 = skull(-16, 2);
  ctx.bezierCurveTo(g1[0], g1[1], g2[0], g2[1], apex[0], apex[1]);
  ctx.closePath();
}


export const COW_CAT: Skin = {
  label: "奶牛",
  /* A tuxedo is a black cat with white markings, not a white cat with black spots: the coat colour
     is the black and the pattern colour is the white. Getting that the other way round is why a
     spotted version reads as a cow rather than as this cat.
     The four values are the reference's own, not near-misses: #141314 black (the same ink the
     solid cat wears), #ffffff white, #d4f044 eye. An off-white #f7f3ea looked like cream next to
     the real marking, and a warmer black turned the hood brown at the edges. */
  furColor: "#141314",
  eyeColor: "#d4f044",
  pupilColor: "#0e0e10",
  /* Mid grey, not the pale tone the black cat wears: this cat's whiskers start on black and run
     out across white, so they have to hold on both. */
  whiskerColor: "rgba(128, 132, 140, 0.62)",
  accentColor: "#d2f244",
  crease: [210, 212, 216],
  /* A tuxedo's nose is pink and its mouth is a dark line, both sitting on white -- the one place on
     this cat where a colour other than black, white or lime earns its keep. */
  nose: { fill: "#d98a92", ink: "#2b2d34" },
  pattern: {
    color: "#ffffff",
    blaze: tuxBlaze,
    ear: { L: false, R: false },
    /* Plain black. The reference tail carries a white band, but on our tail it read as a sock
       clipped round the middle rather than as a marking -- asked for and dropped. */
    tail: 0,
    /* On white, a crease has to be grey: the pale tone that works on #141314 would vanish here,
       and the black one would rule a line across the marking. */
    crease: [178, 181, 187],
    paw: true
  },
  /* 不在这里配：`outline` 由表尾的默认规则给（= 本皮肤的 `furColor`），深色花色一致；
     纯白猫自己配了中灰墨，是唯一例外。想看它落在哪，把 COW 的 `furColor` 临时改成品红即可。 */
};

/* ------------------------------------------------------------------ 芒星 -- */

/** 额头正中一颗小的四芒星：四条二次贝塞尔，控制点全部落在星心上。
 *
 *  这不是"先描一个星形轮廓再填色"——星形的边就是那四条抛物线本身。控制点压在星心上，每条
 *  边于是朝内凹，而两端的切线正好沿坐标轴，相邻两边在尖处反向，尖是折出来的，不是把圆角
 *  一点点收窄收出来的。想让腰更胖，就沿轴把控制点往外推；推满弦上就是菱形。
 *
 *  只走 head 局部坐标：整颗星长在颅骨上，头一转它跟着转，歪头不会让星在额头上滑走。它不
 *  参与身体呼吸 —— 额头不是胸腔，`rig` 收下不用。
 *
 *  尺寸是量出来的，不是调的：crown 在 -32，虹膜上缘在 -14.4，鼻子上缘在 13.3。星心压在
 *  -7.0，上尖收短到 -17.4（比原来离发际更远，也仍高于虹膜上缘），下尖 +6.4 越过眼睛中线、
 *  落到鼻梁上方。下尖能一路往下走，是因为 x = 0 那条线上没有眼睛：内缘在 ±8.2，下尖从
 *  两眼之间穿下去。左右尖 ±8.5 —— 竖长才读成星，四边等长会读成菱形；再宽就会蹭到虹膜
 *  内缘（y = -7.0 处眼睛内缘在 9.8）。 */
function starBlaze(ctx: CanvasRenderingContext2D, _rig: BodyRig, head: BlazeHead) {
  const cos = Math.cos(head.angle);
  const sin = Math.sin(head.angle);
  /* `faceShiftX` 加在局部 x 上：drawFace 是在 head 变换之内 translate 的，所以这个偏移沿
     的是头自己的 x 轴，不是屏幕的水平方向 —— 歪头时星跟着脸一起斜着滑，不会横着走。 */
  const at = (lx: number, ly: number): [number, number] => [
    head.x + (lx + head.faceShiftX) * cos - ly * sin,
    head.y + (lx + head.faceShiftX) * sin + ly * cos
  ];
  const CY = -7.0;
  const UP_TOP = 10.4;
  const UP_BOTTOM = 13.4;
  const SIDE = 8.5;
  /* 控制点离星心多远，按星心到弦中点的比例算。0 = 压在星心上（腰最细，边是纯抛物线）；
     1 = 落在弦上（退化成菱形，没有内凹）。每条边的控制点沿各自的角平分线外推；上两条边
     用收短后的顶部长度，下两条边仍用原来的长度，所以只收上尖、不影响下尖。 */
  const PINCH = 0.24;
  const top = at(0, CY - UP_TOP);
  const right = at(SIDE, CY);
  const bottom = at(0, CY + UP_BOTTOM);
  const left = at(-SIDE, CY);
  const ctl = (sx: number, sy: number): [number, number] =>
    at(PINCH * SIDE * sx, CY + PINCH * (sy < 0 ? UP_TOP : UP_BOTTOM) * sy);
  ctx.beginPath();
  ctx.moveTo(top[0], top[1]);
  const k1 = ctl(1, -1);
  ctx.quadraticCurveTo(k1[0], k1[1], right[0], right[1]);
  const k2 = ctl(1, 1);
  ctx.quadraticCurveTo(k2[0], k2[1], bottom[0], bottom[1]);
  const k3 = ctl(-1, 1);
  ctx.quadraticCurveTo(k3[0], k3[1], left[0], left[1]);
  const k4 = ctl(-1, -1);
  ctx.quadraticCurveTo(k4[0], k4[1], top[0], top[1]);
  ctx.closePath();
}

export const STAR_CAT: Skin = {
  label: "芒星",
  /* 底色就是纯黑猫那只黑：白只出现在额头一颗星上，脸上的胡须、爪、缝线全部照旧落在黑上，
     所以这些取值一律沿用 BLACK_CAT，不做任何提亮 —— 提亮是为了让细节在白底上还看得见，
     这里没有白底。鼻子和嘴同样不配，理由和纯黑猫一样。 */
  furColor: "#141314",
  eyeColor: "#d4f044",
  pupilColor: "#0e0e10",
  whiskerColor: "rgba(128, 132, 140, 0.62)",
  accentColor: "#d2f244",
  crease: [210, 212, 216],
  /* 不配 `nose`：底色和纯黑猫是同一只黑，鼻子和嘴在这块底色上只会变成"贴在脸上的银牌 +
     一根灰弧"，所以整张脸只有眼睛、胡须和额头那颗星。 */
  pattern: {
    color: "#ffffff",
    blaze: starBlaze,
    /* 星只在额头，耳朵、尾巴、爪子都不沾白 —— 这是这只猫和奶牛猫唯一的结构差别。 */
    ear: { L: false, R: false },
    tail: 0,
    /* 白色区域小到装不下任何一条缝线，这个值永远不会被读到；给一个和奶牛猫一样的白上灰，
       是为了将来在星上叠细节时不必再回来改。 */
    crease: [178, 181, 187],
    paw: false
  }
};

/* ------------------------------------------------------------------ 纯白 -- */

/** The first coat that has to break the "ink is the fur colour" rule.
 *
 *  A dark cat's silhouette is self-sufficient: dark fur against a light wallpaper IS the edge, so
 *  an ink of the same colour can stay invisible without losing anything. A white cat has neither
 *  that nor a controlled backdrop -- the window is transparent, the wallpaper belongs to the user,
 *  and the keyboard caps / plate / mouse it sits in front of are all near-white (#f8f8f5 /
 *  #d4d6d1 / #fafaf7). Without its own ink the head dissolves into the wallpaper and the lower body
 *  into the keys, so this is the one coat that carries an outline colour of its own.
 *
 *  Pure white #ffffff, the same value as the cow's markings: a white cat should be white. The fur
 *  then carries almost no contrast against a light wallpaper or the near-white keycaps, and the
 *  silhouette is carried entirely by the ink.
 *
 *  That ink is a mid grey #6b6f78, lighter than the desk props' own #2b2d34 (CAP_INK): on a pure
 *  white coat the darker step reads as a heavy black rim, while this one keeps the edge quiet. The
 *  crease grey is lighter still, so boundary -> structure stays in that order.
 *
 *  Everything else is borrowed, not invented: the pale-coat crease tone from inside the cow's white
 *  patches, the pink nose from the same cat (a white cat really does have a pink nose), the ear
 *  inner pink from that same plate at 0.30 alpha, and the yellow-green iris from the other three.
 *  There is no `pattern` -- no second colour -- so
 *  `paintOnCoat` takes its single-pass branch and `crease` carries all the limb and toe lines. */
export const WHITE_CAT: Skin = {
  label: "纯白",
  furColor: "#ffffff",
  eyeColor: "#d4f044",
  pupilColor: "#0e0e10",
  whiskerColor: "rgba(128, 132, 140, 0.62)",
  accentColor: "#d2f244",
  /* Dark lines on a pale coat: the same grey the cow uses inside its white patches. The pale
     [210,212,216] of the dark coats would vanish here. */
  crease: [178, 181, 187],
  nose: { fill: "#d98a92", ink: "#2b2d34" },
  /* 耳廓内那层粉：借用鼻盘的 #d98a92，压到 0.30 的 alpha 让它只是"透出一点血色"。
     形状是直底 A 的内缩三角：底边在 v=0.12（贴着头顶横线，不越到额头上）、顶点 v=0.86
     （耳尖留白），底角各从耳廓边往里收 0.20 的 u；三边不额外外鼓（bulge 0）、三角统一圆 0.24，
     即直边 + 大圆角的拨片形。用户 17:52 指认「不对，是上一个版本」后回退定稿。 */
  earInner: { fill: "rgba(217, 138, 146, 0.30)", base: 0.12, rise: 0.86, inset: 0.20, bulge: 0, round: 0.24 },
  /* The deliberate exception, in the lighter grey described above. `??=` below leaves it alone.
     The mouth keeps the deeper #2b2d34: a 1.5 wide line has to survive on white. */
  outline: { color: "#6b6f78", width: CONTOUR },
  /* 前肢在身体**里面**，不需要承担「把猫从壁纸上抠出来」那件事，所以不跟着剪影墨走。
     和缝线同族但略深一档的灰：整体轮廓仍是 #6b6f78，前肢边线退到结构层，不会读成
     画上去的骨架。深色三只不配这个字段，`fillInked` 回落到 outline，行为不变。 */
  limbInk: { color: "#9aa0a8", width: CONTOUR }
};

/* 轮廓线 = 该皮肤的**底色**，这是默认规则而不是铁律：表尾给没自己配的皮肤补上。
   墨与毛同色，所以黑处根本看不见 —— 剪影仍然是"毛色填到哪，边就在哪"；只有白斑贴着桌面那
   一段（腹部下缘、白爪）会显出一条黑边，而那正是它需要的一条边。
   纯白猫自己带了中灰墨，`??=` 不会覆盖它；`width` 两边都由 CONTOUR 给，内描边机制四只一致。
   `width` 是墨**落在剪影内**的那部分：`fillInked` / `strokeInked` 都按 2×width 描、再用自身路径
   裁掉外侧一半，所以线在形状里面，猫不会比路径胖。`fillInked` 可另给 strokePath 换描边路径
   （打字臂的肩端不封口），遮罩仍是闭合的自身路径，内描边性质不变。 */
for (const s of [BLACK_CAT, COW_CAT, STAR_CAT, WHITE_CAT] as Skin[]) {
  s.outline ??= { color: s.furColor, width: CONTOUR };
}

/** Keyed by the id that travels through settings and the preview deep links. */
export const SKINS = { black: BLACK_CAT, cow: COW_CAT, star: STAR_CAT, white: WHITE_CAT } as const;
export type SkinId = keyof typeof SKINS;

export function skinById(id: string | undefined): Skin {
  return (id && SKINS[id as SkinId]) || BLACK_CAT;
}

const KB_SHELL = "#24262c";
const KB_SHELL_EDGE = "#363840";
const KB_PLATE = "#d4d6d1";
const KB_SHADOW = "#191a1e";
const CAP_TOP = "#f8f8f5";
const CAP_SIDE = "#d0d2cc";
const CAP_TOP_MOD = "#efefeb";
const CAP_SIDE_MOD = "#c7c9c3";
const CAP_TOP_ORANGE = "#f4a524";
const CAP_SIDE_ORANGE = "#c27a10";
const CAP_INK = "#2c2f36";
const CAP_INK_DOWN = "#111214";
const ACCENT_SIDE = "#8cb014";
const BUBBLE_SIDE = "#c8cac6";
const BUBBLE_FACE = "#ffffff";
const BUBBLE_EDGE = "rgba(38,40,46,0.42)";
const BUBBLE_INK = "#1e2025";
const BUBBLE_SPACE = "#222429";
const BADGE_SIDE = "#22242a";
const BADGE_EDGE = "rgba(20,22,28,0.45)";
const MOUSE_BASE = "#c8cac4";
const MOUSE_PLATE = "#fafaf7";
const MOUSE_SEAM = "rgba(42,45,52,0.56)";
const MOUSE_OUTLINE = "#2b2d34";
const WHEEL_HOUSING = "#2d2f36";
const WHEEL_FACE = "#6b6f78";
/** 闭眼/瞌睡时那条眼弧的墨。四只皮肤底色两极：三只近黑 #141314、一只纯白 #ffffff，
 *  单一颜色要在两端都跟毛色拉开只能取中灰 —— 比黑毛亮、比白毛深。浅黑 #2b2d34 在黑猫上
 *  几乎消失（比毛只亮两级），黄绿眼色又会读成一条发光的线。与白猫轮廓同色，成一组。 */
const CLOSED_EYE_INK = "#6b6f78";
const BTN_LEFT = "#d4f044";
const BTN_RIGHT = "#ff7b3b";
const BTN_MIDDLE = "#92ba12";
/** The only thing that separates one leg from the chest, or one arm from the torso, is a crease
 *  line. Its sign follows the coat (Skin.crease): pale on #141314, dark on #f7f3ea. */

const DESIGN_W = 420;
const DESIGN_H = 440;

/** The seated cat is one spline, not a head balanced on a torso: a spine
 *  from ear tips (t=0) to desk (t=1) with a half-width measured at each slice. */
const CAT = { cx: 196, topY: 82, height: 226 };
/** 颅顶墨面相对 head 原点的偏移，实测值：静息时头盖墨面落在 design y 106（headY 138.4），
 *  即 -32。比 head 命中椭圆的上缘 (-52) 低 20px —— 那个椭圆是宽松的点击区，不是轮廓。耳尖在 y 89。 */
const CROWN_Y = -32;
/** 脸部视差的两档：耳朵落在颅骨上、跟在转头后面只走 0.18，脸群走 0.72（catEngine.ts:7554）。
 *  锚点帧与 drawHeadEars/drawFace 共用这两个常量，装饰的落点才不会和它挂的部件各自漂移。 */
const PARALLAX_EAR = 0.18;
const PARALLAX_FACE = 0.72;
/** 脊柱上的锚点带位：0.40 是 HEAD_NECK_BANDS 里颅交接给躯干的颈带边界；0.55 取肩背段
 *  （BODY_SLICES 0.47→54、0.57→62 之间）。等真正有 neck/back 的装饰时再按墨迹复核。
 *  实测复核（still 姿态）：轮廓最窄在 t 0.38 —— stage y 169、半宽 51，夹在颅骨 60（y 155）
 *  与胸 62（y 207）之间。0.40 就是 y 173、半宽 52。颈饰（项圈/围巾/铃铛）挂这条带：
 *  中心 y≈170，环半径取 hw 52 上下，别用 head 局部坐标——头和躯干是一条路径，头转它不转。 */
const NECK_T = 0.4;
const BACK_T = 0.55;
/** The contour bands, spine parameter first: the head ends at 0.33, 0.40 is the neck
 *  where the skull hands over to the torso, and everything past 0.45 gets the belly swell. Our
 *  slices (below) were measured on the same spine, so each one looks up the band it falls in. */
const HEAD_NECK_BANDS: number[] = [0.12, 0.14, 0.24, 0.33, 0.4, 0.45, 1.01];
const BODY_SLICES: { t: number; hw: number }[] = [
  { t: 0.12, hw: 49 },
  { t: 0.21, hw: 56 },
  { t: 0.3, hw: 60 },
  { t: 0.38, hw: 52 },
  { t: 0.47, hw: 54 },
  { t: 0.57, hw: 62 },
  { t: 0.68, hw: 70 },
  { t: 0.79, hw: 73 },
  { t: 0.9, hw: 69 },
  { t: 0.97, hw: 58 },
  { t: 1.0, hw: 46 }
];

/** The contour ladder: the head, the neck and the belly are three
 *  separate widths, so widening the skull cannot fatten the torso. `t <= 0.40` is the neck and
 *  blends the two knobs instead of switching, which is what keeps a wide head from reading as a
 *  shelf sitting on a narrow body. `belly` is the drowsy swell, applied below the midriff only. */
function contourMult(t: number, s: ShapeParams, belly: number): number {
  const head = t <= HEAD_NECK_BANDS[3];
  if (head) return s.headWidth * (1 + s.jawSquareness * (t <= HEAD_NECK_BANDS[1] ? 0.08 : t <= HEAD_NECK_BANDS[2] ? 0.1 : 0.11));
  if (t <= HEAD_NECK_BANDS[4]) return (s.headWidth * 0.48 + s.bodyChubbiness * 0.52) * (1 + s.jawSquareness * 0.08) * s.neckWidth;
  return s.bodyChubbiness * (t > HEAD_NECK_BANDS[5] ? belly : 1);
}

/** One arc over a whole ear edge: two controls `k` and `k+0.375` of the way from the root to the
 *  apex, both pushed `ratio` edge-lengths off the chord on the side away from the ear's own centroid
 *  -- so the peak deviation is `ratio * bow` wherever `k` puts it, and the two ears mirror without
 * anyone carrying the sign. the default ear measures 0.164 of the
 *  edge off the outer edge and 0.116 off the inner, but with its controls at 0.59/0.97, which throws
 *  The bulge against the apex; `k` is left to the eye. bow = 0 degenerates to the straight triangle. */
function earArc(a: Point, b: Point, k: number, ratio: number, bow: number, centroid: Point) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  let nx = -dy, ny = dx;
  if (((a.x + b.x) / 2 - centroid.x) * nx + ((a.y + b.y) / 2 - centroid.y) * ny < 0) {
    nx = -nx;
    ny = -ny;
  }
  const s = ((ratio * len * bow) / 0.75) / Math.hypot(nx, ny);
  const at = (f: number) => ({ x: a.x + dx * f + nx * s, y: a.y + dy * f + ny * s });
  return { c1: at(k), c2: at(k + 0.375) };
}

/** de Casteljau: the part of a cubic from `a` up to parameter `t`, and the direction it leaves the
 *  cut. The apex rounding is built on that direction, which is what keeps it one sweep. */
function cutCubic(a: Point, c1: Point, c2: Point, b: Point, t: number) {
  const lp = (p: Point, q: Point): Point => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
  const q0 = lp(a, c1), q1 = lp(c1, c2), q2 = lp(c2, b);
  const r0 = lp(q0, q1), r1 = lp(q1, q2);
  const end = lp(r0, r1);
  return { end, c1: q0, c2: r0, tan: { x: end.x - r0.x, y: end.y - r0.y } };
}

function lineIsect(p: Point, d: Point, q: Point, e: Point): Point {
  const cr = d.x * e.y - d.y * e.x;
  if (Math.abs(cr) < 1e-6) return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
  const t = ((q.x - p.x) * e.y - (q.y - p.y) * e.x) / cr;
  return { x: p.x + d.x * t, y: p.y + d.y * t };
}

const KB = { cx: 200, cy: 352, w: 248, h: 74 };
/** The board facing the cat: the mouse sits screen-left of the board and that side's
 *  paw rests on it, so the other paw keeps typing. `viewer` rotates the whole set
 *  180° about the board centre, which mirrors the seat, the plates and the paw.
 *  The seat sits near the board's mid-height; the further it moves off KB.cy, the
 *  more the two facings land on different rows because the mirror is about that line. */
const MOUSE = { x: 44, y: 345, rx: 18.5, ry: 23 };
/** The near row is the board's widest (the trapezoid in `drawKeyboard`), so this is the most the
 *  board reaches either way from its own centre. */
const KB_HALF = (KB.w * (0.995 + 0.04)) / 2;
/** The seat's authored distance off the board centre, and how far the mouse's outer edge therefore
 *  overhangs the board. Both are facing-independent: `viewer` mirrors the set about the board. */
const SEAT_OFF = KB.cx - MOUSE.x;
const MOUSE_OVERHANG = SEAT_OFF + MOUSE.rx;
export type Facing = "cat" | "viewer";
/** The two bases: `screen` rides the screen centre so a pet parked
 *  in a corner does not stare at the opposite corner forever, `window` is the plain straight line
 *  from the eyes to the cursor. */
export type GazeMode = "screen" | "window";

const SLEEP_AFTER_MS = 28_000;
const FREEZE_AFTER_MS = 600_000;
const KEY_DECAY_PER_S = 5;
const MOUSE_HOLD_MS = 2_200;
/** 刷手机的取出、收回、被打断时的快速收回时长（秒）。上划时长是参数 `phoneSwipeTime`。 */
const PHONE_RAISE_S = 0.34;
const PHONE_LOWER_S = 0.28;
const PHONE_ABORT_LOWER_S = 0.16;
/* `MOUSE_BUSY_MS`（320ms「手还在鼠标上」窗口）已删：它让鼠标爪在碰过鼠标后
   继续霸占指针，导致打字时只有另一只爪能动。见 keyDown 里 `mouseBtnHeld` 那段注释。 */
/** The paw branch windows: the released paw lingers on the cap
 *  until its poke clock passes 0.13s, then returns to the curled typing rest if a key was struck
 * within 650ms; the curled rest expires to idle 680ms after the last keystroke. It also
 *  sends the paw back to the pointer here when the mouse moved within 450ms — **deliberately not
 *  ported** (2026-12-14): it makes the paw fly back to the cursor the instant a key is released,
 *  which reads as "the hand never comes off the mouse". A fresh pointer move is the only way back. */
const KEY_RECENT_MS = 650;
const CURL_IDLE_MS = 680;

type PawMode = "idle" | "curled" | "poke" | "mouse" | "phone";

interface Paw {
  side: "L" | "R";
  x: number;
  y: number;
  tx: number;
  ty: number;
  mode: PawMode;
  dip: number;
  key: KeySpec | null;
  /** The poke clock: capped at 0.10s while the key is held,
   *  free-running after the lift; the post-poke branch fires once it passes 0.13. */
  pokeTime: number;
  /** The idle blend weight: a resting paw is drawn as the
   *  seated leg silhouette lines, not as an arm, so this cross-fades the two renderers. */
  idleWeight: number;
}

/** The CatHitZone: the body regions the pointer can grab, pet or poke. */
export type CatZone = "nose" | "chin" | "head" | "body" | "tail";

/** Keycap-shaped bubble that floats up from the board showing what was typed. */
interface Bubble {
  label: string;
  isSpace: boolean;
  x: number;
  tx: number;
  y: number;
  ty: number;
  rot: number;
  at: number;
  life: number;
}

interface Badge {
  label: string;
  color: string;
  x: number;
  y: number;
  at: number;
  life: number;
}

/** Agent-companion speech bubble. Separate from `Bubble` (keycaps): this one sits above the head,
 *  carries a tone colour and an emoji, and can be merged into a ×N counter by the controller.
 *  `lines` is pre-wrapped by `showAgentMessage` so the renderer never measures text mid-draw. */
interface AgentMessage {
  lines: string[];
  source: string;
  emoji: string;
  color: string;
  ink: string;
  count: number;
  at: number;
  life: number;
}

class Spring {
  x = 0;
  v = 0;
  constructor(private stiffness = 180, private damping = 20) {}
  tune(stiffness: number, damping: number) {
    this.stiffness = stiffness;
    this.damping = damping;
  }
  kick(v: number) {
    this.v += v;
  }
  step(dt: number, target = 0) {
    let rest = dt;
    const maxStep = 1 / 240;
    while (rest > 0) {
      const h = Math.min(maxStep, rest);
      this.v += (-this.stiffness * (this.x - target) - this.damping * this.v) * h;
      this.x += this.v * h;
      rest -= h;
    }
    return this.x;
  }
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
/** The local helper at catEngine.ts:4867, used only by the gaze halo blend. */
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / Math.max(1e-3, b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Fade a narrowing iris into the closed-eye ink, so the last yellow-green sliver before the lid
 *  line takes over does not read as a separate glowing streak. Both inputs are #rrggbb. */
const inkMix = (a: string, b: string, t: number) => {
  const ch = (colour: string, i: number) => parseInt(colour.slice(1 + i * 2, 3 + i * 2), 16);
  const r = Math.round(lerp(ch(a, 0), ch(b, 0), t));
  const g = Math.round(lerp(ch(a, 1), ch(b, 1), t));
  const bl = Math.round(lerp(ch(a, 2), ch(b, 2), t));
  return `rgb(${r},${g},${bl})`;
};
const follow = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);

interface Point {
  x: number;
  y: number;
}

export interface FrameInfo {
  tier: "action" | "ambient" | "idle" | "sleep";
  frozen: boolean;
}

export class PetEngine {
  private ctx: CanvasRenderingContext2D;
  private dpr = 1;
  private renderScale = 1;

  private skin: Skin = BLACK_CAT;
  private paused = false;
  private lastInputAt = 0;
  private now = 0;

  private keyAnims = new Map<string, { pressed: boolean; amount: number }>();
  private heldByKey = new Map<number, string>();
  private keyTimes: number[] = [];
  private energy = 0;
  private annoyance = 0;
  private spacePaws = 0;

  private paws: Record<"L" | "R", Paw>;
  private bodyBob = new Spring(140, 16);
  private squash = new Spring(220, 19);
  private headTilt = new Spring(90, 13);
  /** The spine-shear lean, converted to
   *  rad/s units for our integrator, which already substeps at 240 Hz. The slight underdamping
   *  is the weighty follow-through the comment calls out. */
  private leanSpring = new Spring(142.5, 17.2);
  /** The gaze pair: 9.5 Hz near-critically damped -- the "liquid
   *  follow". Output is clamped to ±1.05 like eyeLookX/Y. */
  private eyeXSpring = new Spring(3563, 114.6);
  private eyeYSpring = new Spring(3563, 114.6);
  /** The 2.5D face turn -- "follows a beat behind"
   *  The eyes; consumed as a face-group x-shift in design pixels. */
  private faceTurnSpring = new Spring(332, 27);
  /** The ear spring: 5.2Hz at damping 0.36, so the ears bounce past level
   *  when the mood flips instead of sliding to it. */
  private earPerk = new Spring(1067, 23.5);
  private earFlick: Record<"L" | "R", number> = { L: 0, R: 0 };
  private groove = 0;

  private sleepAmount = 0;
  private wakeStartle = 0;
  private blinkPhase = 0;
  private nextBlinkAt = 2_000;
  private nextFidgetAt = 12_000;

  private mouseOffset = { x: 0, y: 0, tx: 0, ty: 0 };
  private mousePress: Record<string, number> = { left: 0, right: 0, middle: 0, x1: 0 };
  private lastMouseMoveAt = -1e9;
  private pointerSamples: { x: number; y: number; t: number }[] = [];
  private curiosity = 0;
  private cursorNX = 0.5;
  private cursorNY = 0.5;
  /** Cursor over the pet window, starting exactly on the eye reference so a pet that has never
   *  seen a pointer is not permanently cross-eyed at its own frame edge. */
  private cursorRelX = CAT.cx / DESIGN_W;
  private cursorRelY = (CAT.topY + 0.24 * CAT.height) / DESIGN_H;
  private eyeGazeMode: GazeMode = "screen";
  private eyeLookX = 0;
  private eyeLookY = 0;
  private faceTurnX = 0;
  /** 静息眼神：0 = 紧跟光标（有输入时的原样），输入停下后平滑升到 1 = 目光回正并偶尔自己瞟一眼。
   *  只混合喂给弹簧的目标值，弹簧刚度、增益、脸转增益全部沿用原参数。 */
  private restGaze = 0;
  /** 打字注视：0 = 目光由光标/静息决定，升到 1 = 目光下移到键盘。按键即时就位、松键后平滑抬起，
   *  鼠标活跃时归零。只改喂给弹簧的目标值。 */
  private typeLook = 0;
  /** 静息随机动作共用一个调度钟：每次排期随机挑「瞟一眼」或「歪头」。
   *  nextIdleAt<0 表示还没排下一次；idleUntil 是当前动作收势时刻。 */
  private nextIdleAt = -1;
  private idleUntil = 0;
  private glance = { x: 0, y: 0 };
  private glanceTarget = { x: 0, y: 0 };
  /** 静息随机歪头：与 AI 状态的 moodTilt 分开累加，互不抢占。 */
  private idleTilt = 0;
  private idleTiltTarget = 0;
  /** 静息刷手机：一集独立的 raise → browse → lower 状态机。手机只在静息里出现，
   *  任何输入都会立刻打断（markInput → lowerPhone），睡着时不会触发。 */
  private phonePhase: "idle" | "raise" | "browse" | "lower" = "idle";
  private phoneAmount = 0;
  private phoneLowerFast = false;
  private phoneUntil = 0;
  private phoneNextAt = -1;
  /** 本集是否“拖到被唤醒”：静息收尾选中刷手机时置真，浏览不设时限，输入才收。 */
  private phoneLinger = false;
  /** 静息收尾的掷骰结果：null = 尚未到收尾时刻，sleep = 睡觉，phone = 一直刷手机。输入唤醒后清空重来。 */
  private restEndChoice: "sleep" | "phone" | null = null;
  private phoneNextSwipeAt = 0;
  private phoneSwipeAt = -1;
  private phoneScroll = 0;
  private phoneScrollTarget = 0;
  private phoneTilt = 0;
  private phoneTiltTarget = 0;
  /** 目光落向手机屏幕的权重：0 = 原来的光标/静息/打字注视，1 = 看屏幕。 */
  private phoneLook = 0;
  private spineLean = 0;
  private breath = 0;
  private tailPhase = 0;
  private tailFlick = 0;
  private wheelAngle = 0;
  private scrollFlash = 0;
  private kbBounce = 0;
  private kbTilt = 0;
  private kbFacing: Facing = "cat";
  private mouseHeld: Record<string, boolean> = { left: false, right: false, middle: false };
  private bubbles: Bubble[] = [];
  private badges: Badge[] = [];
  private agentMessages: AgentMessage[] = [];
  private agentLayout: { cx: number; cy: number; scale: number; closeX: number; closeY: number; radius: number } | null = null;
  /** Window-normalised bounds of the AI bubble currently painted, or null when hidden. */
  private agentBubbleBounds: [number, number, number, number] | null = null;
  private bubbleSeq = 1;
  /** 轻量情绪歪头：thinking 持续托腮的近似（头微歪），由控制器按状态给目标，弹簧收敛。 */
  private moodTilt = 0;
  private moodTiltTarget = 0;

  private headX = CAT.cx;
  private headY = CAT.topY + PET_PARAMS.shape.headT * CAT.height;
  private headAngle = 0;

  /** Dev-only layer switches so a preview page can show one part of the scene. */
  show = { cat: true, desk: true };
  /** Dev-only: alpha of the body fill, which is also the skull; the preview page's
   *  透视头部 toggle lowers it to expose the ear roots. Ships at 1 — a no-op —
   *  because real window opacity lives in the canvas CSS, not in scene alpha. */
  bodyAlpha = 1;

  /** Panel switches. Both effects are spawn-time, so turning one off only stops
   *  new ones; what is already on screen ages out on its own. */
  keyBubbles = true;
  clickBubbles = true;

  /** Layer hook the shell fills in. It is called at the five seams of the cat's own draw order with
   *  The ctx still in design coordinates, which is what `anchorFrame` resolves against -- so a
   *  decoration paints exactly where its `Layer` says without the engine knowing what a duck is.
   *  `state` 只有三个数（时钟、最近按键、倾斜速度），挂件拿它做自己的动画，引擎不替它算摆动。 */
  onLayer?: (layer: Layer, ctx: CanvasRenderingContext2D, state: DecoState) => void;

  constructor(canvas: HTMLCanvasElement, skin: Skin = BLACK_CAT) {
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) throw new Error("2d context unavailable");
    this.ctx = ctx;
    this.skin = skin;
    this.paws = { L: this.makePaw("L"), R: this.makePaw("R") };
  }

  private makePaw(side: "L" | "R"): Paw {
    // Paws spawn folded in front of the belly (the idle rest), not on the keycaps.
    const b = this.spinePoint(1);
    const x = b.x + (side === "L" ? -19 : 19);
    return {
      side,
      x,
      y: b.y,
      tx: x,
      ty: b.y,
      mode: "idle",
      dip: 0,
      key: null,
      pokeTime: 0,
      idleWeight: 1
    };
  }

  setSkin(skin: Skin) {
    this.skin = skin;
  }

  /** The board's rest angle is a setting (0 = flat on the desk), not a constant. */
  setKbTilt(deg: number) {
    this.kbTilt = (deg * Math.PI) / 180;
  }

  /** Rotates the whole desk set about the board centre. The seat, the plates and the
   *  mousing paw follow; the gaze and lean deliberately never do (the 2026-12-09 model). */
  setKbFacing(facing: Facing) {
    if (facing === this.kbFacing) return;
    this.kbFacing = facing;
    // Drop any paw parked on the old seat so the frame loop re-assigns it to the new side.
    if (this.paws.L.mode === "mouse") this.paws.L.mode = "idle";
    if (this.paws.R.mode === "mouse") this.paws.R.mode = "idle";
  }

  /** Normalises anything unexpected to `screen`. */
  setGazeMode(mode: GazeMode) {
    this.eyeGazeMode = mode === "window" ? "window" : "screen";
  }

  /** Board centre, placed by rule rather than by hand: the cat sits at the middle of the *whole* desk
   *  set (board span union mouse span), not the middle of the board. Centring it on the board leaves
   *  The union lopsided toward the seat, which is what stretches the reaching arm. The mouse overhangs
   *  The board by `MOUSE_OVERHANG - KB_HALF`, so the union centre sits half of that off the board
   *  centre -- and the board has to give way by the same amount on the seat's far side.
   *  The cat never moves, so the shell's static `CAT_E` silhouette stays exact, in both facings. */
  private get kbCx(): number {
    const give = (MOUSE_OVERHANG - KB_HALF) / 2;
    return CAT.cx + (this.kbFacing === "cat" ? give : -give);
  }

  /** Mouse plate centre: `viewer` is the `cat` seat rotated 180° about the board centre. */
  private mouseSeat(): { x: number; y: number } {
    const kb = this.kbCx;
    return this.kbFacing === "cat"
      ? { x: kb - SEAT_OFF, y: MOUSE.y }
      : { x: kb + SEAT_OFF, y: 2 * KB.cy - MOUSE.y };
  }

  /** The paw that rests on the pointer, always the side the seat sits on. */
  private get mousePaw(): "L" | "R" {
    return this.kbFacing === "cat" ? "L" : "R";
  }

  /** 静息瞟视的候选目标，design 坐标。键盘/鼠标随朝向漂移，所以现算；桌面两点是空位。
   *  以后加「看屏幕外」之类的动作，往这张表里添点即可。 */
  private glanceSpots(): Point[] {
    const seat = this.mouseSeat();
    return [
      { x: this.kbCx, y: KB.cy }, // 键盘中央
      { x: seat.x, y: seat.y }, // 鼠标盘
      { x: 62, y: 300 }, // 桌面左侧空位
      { x: DESIGN_W - 62, y: 300 } // 桌面右侧空位
    ];
  }

  /** 把一个 design 坐标换成和光标同一套的 gaze 值：先取相对眼睛的归一化偏移，再过 tanh 增益。
   *  这样「看键盘」和光标停在键盘上时眼睛转的角度一致，不会过冲或不到位。 */
  private gazeAt(p: Point): Point {
    const g = PET_PARAMS.motion;
    const eyeX = CAT.cx / DESIGN_W;
    const eyeY = (CAT.topY + 0.24 * CAT.height) / DESIGN_H;
    return {
      x: Math.tanh((p.x / DESIGN_W - eyeX) * g.gazeLocalGainX),
      y: Math.tanh((p.y / DESIGN_H - eyeY) * g.gazeLocalGainY)
    };
  }

  setPaused(paused: boolean) {
    this.paused = paused;
    if (paused) {
      this.cancelPhone();
      this.restEndChoice = null;
      this.heldByKey.clear();
      this.keyAnims.clear();
      this.bubbles.length = 0;
      this.badges.length = 0;
      for (const b of Object.keys(this.mouseHeld)) this.mouseHeld[b] = false;
    }
  }

  resize(cssW: number, cssH: number, dprRaw: number, renderScale = 1) {
    this.renderScale = renderScale;
    // Caps the backing-store dpr so a hi-dpi
    // monitor cannot inflate the canvas; we only ship Windows, so the cap is 2.
    this.dpr = Math.min(2, Math.max(dprRaw || 1, 1));
    const canvas = this.ctx.canvas;
    canvas.width = Math.max(1, Math.round(cssW * this.dpr));
    canvas.height = Math.max(1, Math.round(cssH * this.dpr));
  }

  /** The desktop viewport: one uniform scale, never a stretch -- the
   *  stage fits the backing store and pins to the bottom-right, so an off-ratio window
   *  letterboxes on the top/left instead of deforming the cat. The `renderScale * dpr` cap is
   * inert while the window keeps the 420:440 stage ratio, exactly. */
  getViewportTransform(): { scale: number; offsetX: number; offsetY: number } {
    const cw = this.ctx.canvas.width;
    const ch = this.ctx.canvas.height;
    const fit = Math.min(cw / DESIGN_W, ch / DESIGN_H);
    const scale = Math.min(fit, this.renderScale * this.dpr);
    return { scale, offsetX: cw - DESIGN_W * scale, offsetY: ch - DESIGN_H * scale };
  }

  /** Client px -> design space, minus the peek inverse. */
  clientToLogical(clientX: number, clientY: number): Point {
    const rect = this.ctx.canvas.getBoundingClientRect();
    const cw = this.ctx.canvas.width;
    const ch = this.ctx.canvas.height;
    const x = (clientX - rect.left) * (cw / Math.max(1, rect.width));
    const y = (clientY - rect.top) * (ch / Math.max(1, rect.height));
    const vt = this.getViewportTransform();
    return { x: (x - vt.offsetX) / vt.scale, y: (y - vt.offsetY) / vt.scale };
  }

  /** Client px -> the window-normalised basis the gaze's local half reads directly
   *. */
  clientToWindow(clientX: number, clientY: number): Point {
    const p = this.clientToLogical(clientX, clientY);
    return { x: p.x / DESIGN_W, y: p.y / DESIGN_H };
  }

  /** The keycaps and tap hotspots never start a window drag, so
   *  presses on the desk props must not grab the pet either. Returns the prop under a
   *  client point, or null where dragging the window is allowed. */
  hitPropAt(clientX: number, clientY: number): "keyboard" | "mouse" | null {
    const p = this.clientToLogical(clientX, clientY);
    const kdx = p.x - this.kbCx;
    const kdy = p.y - KB.cy;
    const c = Math.cos(this.kbTilt);
    const s = Math.sin(this.kbTilt);
    if (Math.abs(c * kdx + s * kdy) <= KB.w / 2 && Math.abs(-s * kdx + c * kdy) <= KB.h / 2) {
      return "keyboard";
    }
    const seat = this.mouseSeat();
    const mdx = p.x - (seat.x + this.mouseOffset.x);
    const mdy = p.y - (seat.y + this.mouseOffset.y);
    if ((mdx / MOUSE.rx) ** 2 + (mdy / MOUSE.ry) ** 2 <= 1) return "mouse";
    return null;
  }

  /** The keycap under a client point, or null on the shell border / between caps.
   *  Caps in the gaps fall through to window drag, same as a null hit.
   *  Exact inverse of the drawKeyboard
   *  mapping: tilt and bounce out first, then mirrored row/units and the per-row
   *  depthScale, which only scales x so the row drops straight out of y. */
  hitKeyAt(clientX: number, clientY: number): KeySpec | null {
    const p = this.clientToLogical(clientX, clientY);
    const c = Math.cos(this.kbTilt);
    const s = Math.sin(this.kbTilt);
    const dx = p.x - this.kbCx;
    const dy = p.y - (KB.cy + this.kbBounce * 1.1);
    const lx = c * dx + s * dy;
    const ly = -s * dx + c * dy;
    const innerW = KB.w - 7 * 2;
    const innerH = KB.h - 6 * 2;
    const gap = 0.9;
    const rowTop = Math.floor((ly + innerH / 2) / (innerH / BOARD_ROWS));
    if (rowTop < 0 || rowTop >= BOARD_ROWS) return null;
    const depthScale = 0.94 + ((rowTop + 0.5) / BOARD_ROWS) * 0.09;
    const boardU = (lx / depthScale + innerW / 2 - gap * 0.5) / (innerW / BOARD_UNITS);
    const catFacing = this.kbFacing === "cat";
    for (const key of KEYS) {
      if ((catFacing ? BOARD_ROWS - key.row - 1 : key.row) !== rowTop) continue;
      const u0 = catFacing ? BOARD_UNITS - key.u - key.w : key.u;
      if (boardU >= u0 && boardU < u0 + key.w - gap / (innerW / BOARD_UNITS)) return key;
    }
    return null;
  }

  /** Hit-test the cat zones with our live spine: the
   *  ellipses ride breath/lean through spinePoint and the head through
   *  headAngle/faceTurn, and the tail is the very bezier drawTail strokes.
   *  Order matters: nose before tail, chin after tail, then head, then body. */
  hitCatZoneAt(clientX: number, clientY: number): CatZone | null {
    const p = this.clientToLogical(clientX, clientY);
    const wShift = this.faceTurnX * 0.72;
    const cos = Math.cos(this.headAngle);
    const sin = Math.sin(this.headAngle);
    const rotHead = (lx: number, ly: number): Point => ({
      x: this.headX + lx * cos - ly * sin,
      y: this.headY + lx * sin + ly * cos
    });
    const inEllipse = (c: Point, rx: number, ry: number) => {
      const dx = (p.x - c.x) / rx;
      const dy = (p.y - c.y) / ry;
      return dx * dx + dy * dy <= 1;
    };
    if (inEllipse(rotHead(wShift, 11), 34, 28)) return "nose";
    const tail = this.tailCurve();
    const rad = 8;
    let prev = tail.start;
    for (let i = 1; i <= 10; i++) {
      const t = i / 10;
      const u = 1 - t;
      const pt = {
        x: u * u * u * tail.start.x + 3 * u * u * t * tail.c1.x + 3 * u * t * t * tail.c2.x + t * t * t * tail.end.x,
        y: u * u * u * tail.start.y + 3 * u * u * t * tail.c1.y + 3 * u * t * t * tail.c2.y + t * t * t * tail.end.y
      };
      const dx = pt.x - prev.x, dy = pt.y - prev.y;
      const lenSq = dx * dx + dy * dy;
      const proj = lenSq > 1e-4 ? Math.max(0, Math.min(1, ((p.x - prev.x) * dx + (p.y - prev.y) * dy) / lenSq)) : 0;
      if (Math.hypot(p.x - (prev.x + dx * proj), p.y - (prev.y + dy * proj)) <= rad) return "tail";
      prev = pt;
    }
    if (inEllipse(rotHead(wShift * 0.75, 41), 35, 19)) return "chin";
    if (inEllipse(rotHead(0, -14), 58, 38)) return "head";
    if (inEllipse(this.spinePoint(0.72), 68, 56)) return "body";
    return null;
  }

  /** The live frame a decoration mounts on, in design coordinates. The origin already carries that
   *  frame's own offset and its own face-parallax term, and the angle already carries the part's own
   *  rotation, so a `Mount` never re-derives head rotation or ear lean. */
  anchorFrame(name: AnchorName): AnchorFrame {
    switch (name) {
      case "crown":
        return this.headFrame(this.faceTurnX * PARALLAX_EAR, 0, CROWN_Y);
      case "face":
        return this.headFrame(this.faceTurnX * PARALLAX_FACE, 0, 0);
      case "ear.L":
      case "ear.R":
        return this.earFrame(name === "ear.L" ? -1 : 1);
      case "neck":
        return this.spineFrame(NECK_T);
      case "back":
        return this.spineFrame(BACK_T);
      case "desk":
        return { x: this.kbCx, y: KB.cy + this.kbBounce * 1.1, angle: this.kbTilt };
    }
  }

  /** A point in the head group -- `parallaxX` is the turn term already scaled to that group's tier --
   *  landed in design coordinates, with the group's rotation as the frame angle. */
  private headFrame(parallaxX: number, lx: number, ly: number, extra = 0): AnchorFrame {
    const c = Math.cos(this.headAngle);
    const s = Math.sin(this.headAngle);
    const x = parallaxX + lx;
    return {
      x: this.headX + x * c - ly * s,
      y: this.headY + x * s + ly * c,
      angle: this.headAngle + extra
    };
  }

  /** The ear the cat has right now. Three callers -- the layer decision, the decoration anchors
   *  and `drawEars` -- used to each build this from the same four state numbers, which is three
   *  places to forget when a new driver is added. */
  private currentEar(): EarParams {
    return resolveEar({
      annoyance: this.annoyance,
      energy: this.energy,
      sleep: this.sleepAmount,
      curiosity: this.curiosity
    });
  }

  /** The ear's own hinge: the same mount and lean `drawEars` places its root with, so a piece hung
   *  here rides perk, flick and the airplane fold instead of re-deriving them. */
  private earFrame(side: -1 | 1): AnchorFrame {
    const p = this.currentEar();
    const flatten = Math.max(0, -this.earPerk.x);
    const flick = side === -1 ? this.earFlick.L : this.earFlick.R;
    const lean =
      p.lean - this.earPerk.x * p.perkLean + Math.sin(flick * Math.PI) * PET_PARAMS.motion.flickLean;
    return this.headFrame(
      this.faceTurnX * PARALLAX_EAR,
      side * (p.rootCx + flatten * p.spread),
      p.pivotY + flatten * p.drop,
      lean
    );
  }

  /** A point on the spine, standing upright against the body's own lean: local -y leaves the
   *  surface, so a piece authored standing up stays standing up while the cat hunches. */
  private spineFrame(t: number): AnchorFrame {
    const e = 0.02;
    const a = this.spinePoint(Math.max(0, t - e));
    const b = this.spinePoint(Math.min(1, t + e));
    return {
      x: (a.x + b.x) / 2,
      y: (a.y + b.y) / 2,
      angle: Math.atan2(b.y - a.y, b.x - a.x) - Math.PI / 2
    };
  }

  /** Keyboard unit/row -> board-local point, then into canvas space through the
   * board's own tilt. `depthScale` is the fake perspective: far rows are
   *  narrower, so the board reads as lying flat on the desk. `frac` picks a point
   *  across the cap, which is how the spacebar gets pressed near either end. */
  private keyLocal(key: KeySpec, frac = 0.5): Point {
    const padX = 7;
    const padY = 6;
    const innerW = KB.w - padX * 2;
    const innerH = KB.h - padY * 2;
    const uCol = key.u + key.w * frac;
    const rowPos = key.row + 0.5;
    const screenU = this.kbFacing === "cat" ? BOARD_UNITS - uCol : uCol;
    const screenRow = this.kbFacing === "cat" ? BOARD_ROWS - rowPos : rowPos;
    const depthScale = 0.94 + (screenRow / BOARD_ROWS) * 0.09;
    const x = (-innerW / 2 + (screenU / BOARD_UNITS) * innerW) * depthScale;
    const y = -innerH / 2 + (screenRow / BOARD_ROWS) * innerH;
    return { x, y };
  }

  private toCanvas(p: Point): Point {
    const c = Math.cos(this.kbTilt);
    const s = Math.sin(this.kbTilt);
    return {
      x: this.kbCx + p.x * c - p.y * s,
      y: KB.cy + this.kbBounce * 1.1 + p.x * s + p.y * c,
    };
  }

  private keyCenter(key: KeySpec, frac = 0.5): Point {
    return this.toCanvas(this.keyLocal(key, frac));
  }

  private markInput(t: number) {
    this.lastInputAt = t;
    this.restEndChoice = null;
    if (this.sleepAmount > 0.45) this.wakeStartle = 1;
    this.sleepAmount = Math.max(0, this.sleepAmount - 0.2);
    if (this.phonePhase !== "idle") this.lowerPhone(t, true);
  }

  /** 预览/调试用：立刻开始一集刷手机，绕过静息门控。正常流程由静息调度触发。 */
  triggerPhone(now = this.now) {
    if (this.paused || this.phonePhase !== "idle") return false;
    this.startPhone(now);
    return true;
  }

  /** 拖拽窗口等非输入事件也能收起手机；输入打断走 markInput。 */
  dismissPhone() {
    if (this.phonePhase !== "idle") this.lowerPhone(this.now, true);
  }

  keyDown(vk: number, repeat: boolean, t: number, fromDirectClick = false) {
    if (this.paused) return;
    this.now = t;
    this.markInput(t);
    const key = KEY_BY_VK.get(vk);
    if (!key) return;
    this.keyTimes.push(t);
    if (!repeat) this.bodyBob.kick(2.2);
    this.squash.kick(1.4);
    this.tailFlick = Math.min(1, this.tailFlick + 0.5);

    this.heldByKey.set(vk, key.id);
    const anim = this.keyAnims.get(key.id) ?? { pressed: false, amount: 0 };
    anim.pressed = true;
    anim.amount = 1;
    this.keyAnims.set(key.id, anim);
    if (repeat) return;

    this.kbBounce = Math.min(1, this.kbBounce + 0.45);

    // A click ON a keycap is keyboard input, not mouse
    // use, so the pointer paw frees up and strikes the key instead.
    if (fromDirectClick) {
      this.mouseHeld.left = false;
      this.lastMouseMoveAt = -10000;
    }

    /* 打字就是「手离开鼠标」。只让**另一只**爪去敲键，鼠标侧那只一直悬在指针上
       （`MOUSE_BUSY_MS` 320ms 的 mousing 判定 + `MOUSE_HOLD_MS` 2.2s 的 mouseActive），
       所以动一下鼠标之后连着打字，那只爪从头到尾不下来 —— 用户 2026-12-14 的原话就是
       「点完键盘还是会立即回到鼠标上」「连续接着点动键盘，也不会回鼠标上」。
       现在只要没有真的按着鼠标键，敲键就把鼠标爪从指针上摘下来，两只爪都回身前；
       想让它回指针，必须有**一次新的鼠标移动**（mouseMove 里那两处赋值）。 */
    const mouseBtnHeld = this.mouseHeld.left || this.mouseHeld.right;
    if (!mouseBtnHeld && this.paws[this.mousePaw].mode === "mouse") {
      this.paws[this.mousePaw].mode = "idle";
    }
    const mousing = mouseBtnHeld;
    const isSpace = key.kind === "space";
    const freePaw: "L" | "R" = this.mousePaw === "L" ? "R" : "L";
    let side: "L" | "R";
    let frac = 0.5;
    if (isSpace) {
      side = mousing ? freePaw : this.spacePaws++ % 2 ? "R" : "L";
      frac = side === "L" ? 0.68 : 0.32;
    } else if (mousing) {
      side = freePaw;
    } else {
      side = this.keyCenter(key, frac).x < this.kbCx ? "L" : "R";
    }
    const center = this.keyCenter(key, frac);
    const paw = this.paws[side];
    paw.mode = "poke";
    paw.key = key;
    paw.tx = center.x;
    paw.ty = center.y;
    paw.dip = 1;

    if (key.bubble) this.spawnBubble(key.bubble, isSpace, center.x, t);
    if (Math.random() < 0.16) {
      if (Math.random() < 0.5) this.earFlick.L = 1;
      else this.earFlick.R = 1;
    }

    const burst = this.keyTimes.filter((k) => t - k < 180).length;
    if (burst >= 4) this.annoyance = Math.min(1, this.annoyance + 0.34);
  }

  keyUp(vk: number) {
    const id = this.heldByKey.get(vk);
    if (!id) return;
    this.heldByKey.delete(vk);
    const anim = this.keyAnims.get(id);
    if (anim && ![...this.heldByKey.values()].includes(id)) {
      anim.pressed = false;
    }
  }

  /** AI companion bubble. `count>1` renders a ×N badge so repeated identical notices merge. The
   *  engine only stores and paints; the controller owns TTL, merging and tone-to-colour mapping.
   *  Long text wraps at the design width so the renderer never has to measure mid-draw. */
  showAgentMessage(text: string, color: string, emoji = "", count = 1, life = 6000, t = this.now, ink = BUBBLE_INK, source = "") {
    const label = String(source).trim().slice(0, 24);
    const maxChars = label ? 10 : 13;
    const lines: string[] = [];
    for (const segment of String(text).split("\n")) {
      for (let i = 0; i < segment.length; i += maxChars) lines.push(segment.slice(i, i + maxChars));
      if (segment.length === 0) lines.push("");
    }
    if (lines.length > 2) lines.length = 2;
    this.agentMessages.length = 0;
    this.agentMessages.push({ lines, source: label, emoji, color, ink, count, at: t, life });
  }

  /** Close the visible bubble without changing the session's underlying AI state. */
  dismissAgentMessage() {
    this.agentMessages.length = 0;
    this.agentLayout = null;
    this.agentBubbleBounds = null;
  }

  /** Bounds of the on-screen bubble in window-normalised coordinates, so the shell can make that
   *  area capturable for the close button (it floats outside the cat silhouette). */
  getAgentBubbleBounds(): [number, number, number, number] | null {
    return this.agentBubbleBounds;
  }

  /** The close button uses the exact live bubble transform, including its entrance scale. */
  hitAgentCloseAt(clientX: number, clientY: number): boolean {
    const box = this.agentLayout;
    if (!box || this.agentMessages.length === 0) return false;
    const p = this.clientToLogical(clientX, clientY);
    return Math.hypot(p.x - box.closeX, p.y - box.closeY) <= box.radius / box.scale;
  }

  /** Remove every agent bubble immediately (used when a session returns to idle). */
  clearAgentMessages() {
    this.dismissAgentMessage();
  }

  /** Mood-driven head tilt target in design radians; the spring lives in update(). */
  setMoodTilt(tilt: number) {
    this.moodTiltTarget = tilt;
  }

  private isKeyHeld(id: string): boolean {
    for (const heldId of this.heldByKey.values()) if (heldId === id) return true;
    return false;
  }

  /** `nx/ny` is the cursor normalised over the whole virtual screen, `rx/ry` over the pet
   * window only; both are kept because the two bases mean different things
   *. */
  mouseMove(nx: number, ny: number, rx: number, ry: number, t: number) {
    if (this.paused) return;
    /* 微抖不算"用过鼠标"。 在指针入口先过两道闸，
       我们原来一道都没有，钩子只要报 2px 就把鼠标侧前爪抢回指针：
       ① 位移小于抖动阈值（醒着 0.28% 屏宽、犯困 0.6%）直接丢弃——光学传感器的
          抖动既不该叫醒猫，也不该把爪子从身前拽走；
       ② 刚打完字（500ms 内）时，小于 1.5% 屏宽的位移也丢弃——点一下键帽之后手抖
          两下，爪子应该留在身前，而不是瞬间跳回鼠标。
       阈值用归一化屏幕坐标（0..1），所以换显示器不用重算。被丢弃的位移不写回
       `cursorNX/NY`，慢速漂移会一直累加到过闸为止。 */
    const moved = Math.hypot(nx - this.cursorNX, ny - this.cursorNY);
    if (moved < (this.sleepAmount > 0.35 ? 0.006 : 0.0028)) return;
    const lastKey = this.keyTimes.length ? this.keyTimes[this.keyTimes.length - 1] : -1e9;
    if ((t - lastKey < 1000 || this.heldByKey.size > 0) && moved < 0.015) return;
    this.now = t;
    this.markInput(t);
    this.cursorNX = nx;
    this.cursorNY = ny;
    this.cursorRelX = rx;
    this.cursorRelY = ry;
    // Multiplies both axes by dir = -1 when the keyboard faces the cat
    // The desk is the user's desktop seen from behind, so the
    // plate drifts opposite the cursor on both axes.
    const dir = this.kbFacing === "cat" ? -1 : 1;
    this.mouseOffset.tx = (nx - 0.5) * 22 * dir;
    this.mouseOffset.ty = (ny - 0.5) * 9 * dir;
    this.lastMouseMoveAt = t;
    // Re-parks the pointer paw in its input handler, not in the
    // frame loop: a paw resting in "curled" only leaves that mode when *every* key goes quiet,
    // so the other paw typing would otherwise pin it there while the pointer is in use.
    this.paws[this.mousePaw].mode = "mouse";
    this.pointerSamples.push({ x: nx, y: ny, t });
    while (this.pointerSamples.length > 6) this.pointerSamples.shift();
    const a = this.pointerSamples[0];
    const b = this.pointerSamples[this.pointerSamples.length - 1];
    const dt = Math.max(1, b.t - a.t);
    const speed = Math.hypot(b.x - a.x, b.y - a.y) / (dt / 1000);
    if (speed > 0.92) this.curiosity = Math.min(1, this.curiosity + PET_PARAMS.motion.curiosityGain);
  }

  mouseDown(button: string, t: number) {
    if (this.paused) return;
    this.now = t;
    this.markInput(t);
    this.mousePress[button] = 1;
    if (button in this.mouseHeld) this.mouseHeld[button] = true;
    this.tailFlick = Math.min(1, this.tailFlick + 0.4);
    this.spawnBadge(button, t);
    this.paws[this.mousePaw].mode = "mouse";
    this.lastMouseMoveAt = t;
  }

  mouseUp(button: string, t: number) {
    this.now = t;
    this.mousePress[button] = 0;
    if (button in this.mouseHeld) this.mouseHeld[button] = false;
  }

  mouseWheel(delta: number, t: number) {
    if (this.paused || delta === 0) return;
    this.now = t;
    this.markInput(t);
    this.wheelAngle += Math.sign(delta) * 0.48;
    this.scrollFlash = 1;
    this.lastMouseMoveAt = t;
    this.paws[this.mousePaw].mode = "mouse";
  }

  private spawnBadge(button: string, t: number) {
    if (!this.clickBubbles) return;
    const label = button === "left" ? "LMB" : button === "right" ? "RMB" : button === "middle" ? "MMB" : "";
    if (!label) return;
    const color =
      button === "left" ? this.skin.accentColor : button === "right" ? BTN_RIGHT : BTN_MIDDLE;
    // The plate that faces the board is the left button, so which screen side that
    // is depends on where the seat sits.
    const inner = this.kbFacing === "cat" ? 1 : -1;
    const sideShift = (button === "left" ? 10 : button === "right" ? -10 : 0) * inner;
    const seat = this.mouseSeat();
    if (this.badges.length >= 2) this.badges.shift();
    this.badges.push({
      label,
      color,
      x: clamp(seat.x + this.mouseOffset.x + sideShift, 24, DESIGN_W - 24),
      y: seat.y + this.mouseOffset.y - 30,
      at: t,
      life: 560,
    });
  }

  private spawnBubble(label: string, isSpace: boolean, keyX: number, t: number) {
    if (!this.keyBubbles) return;
    if (this.bubbles.length >= 6) this.bubbles.shift();
    const baseX = clamp(keyX * 0.45 + this.kbCx * 0.55, 125, DESIGN_W - 105);
    const staggerY = 258 + ((this.bubbleSeq % 3) - 1) * 10 + (Math.random() - 0.5) * 6;
    this.bubbles.push({
      label,
      isSpace,
      x: baseX,
      tx: baseX,
      y: 292,
      ty: staggerY,
      rot: ((Math.random() - 0.5) * 4.5 * Math.PI) / 180,
      at: t,
      life: 940,
    });
    this.bubbleSeq++;
    this.layoutBubbles();
  }

  /** Bubbles queue up along the desk instead of stacking on each other. */
  private layoutBubbles() {
    if (this.bubbles.length === 0) return;
    const gap = 3.5;
    const widths = this.bubbles.map((b) => (b.isSpace ? 40 : Math.max(25, b.label.length * 7.5 + 14)));
    const totalW = widths.reduce((a, b) => a + b, 0) + gap * (this.bubbles.length - 1);
    const anchor = this.kbCx + 12;
    let cursor = clamp(anchor - totalW * 0.5, 126, DESIGN_W - 82 - totalW);
    this.bubbles.forEach((b, i) => {
      b.tx = cursor + widths[i] * 0.5;
      cursor += widths[i] + gap;
    });
  }

  /** Live conditions decide how much frame budget the next tick deserves. */
  private tier(): FrameInfo["tier"] {
    if (this.sleepAmount > 0.98 && this.annoyance < 0.02) return "sleep";
    if (
      this.energy > 0.05 ||
      this.annoyance > 0.05 ||
      this.wakeStartle > 0.01 ||
      this.blinkPhase > 0 ||
      this.scrollFlash > 0.02 ||
      this.phonePhase !== "idle" ||
      this.phoneAmount > 0.001 ||
      this.bubbles.length > 0 ||
      this.badges.length > 0 ||
      this.kbBounce > 0.01 ||
      Math.abs(this.bodyBob.v) + Math.abs(this.squash.v) > 4 ||
      this.keyAnims.size > 0 ||
      /* Promotes on motion itself: a settling lean or head spring,
         or a paw still chasing its target, all earn full-rate frames until they stop moving. */
      Math.abs(this.leanSpring.v) > 0.04 ||
      Math.abs(this.headTilt.v) > 0.04 ||
      Math.hypot(this.paws.L.x - this.paws.L.tx, this.paws.L.y - this.paws.L.ty) > 1.5 ||
      Math.hypot(this.paws.R.x - this.paws.R.tx, this.paws.R.y - this.paws.R.ty) > 1.5
    ) {
      return "action";
    }
    if (this.now - this.lastMouseMoveAt < MOUSE_HOLD_MS || this.sleepAmount > 0.02) return "ambient";
    return "idle";
  }

  frame(now: number): FrameInfo {
    const idleFor = now - this.lastInputAt;
    if (idleFor > FREEZE_AFTER_MS && this.sleepAmount > 0.99) {
      return { tier: "sleep", frozen: true };
    }
    this.now = now;
    const dt = clamp((now - this.lastFrameAt) / 1000, 0, 0.05);
    this.lastFrameAt = now;
    this.update(dt, now);
    this.draw();
    return { tier: this.tier(), frozen: false };
  }

  private lastFrameAt = 0;

  private update(dt: number, now: number) {
    const m = PET_PARAMS.motion;
    this.keyTimes = this.keyTimes.filter((t) => now - t < 950);
    const targetEnergy = this.paused ? 0 : Math.min(1, this.keyTimes.length / 7);
    this.energy += (targetEnergy - this.energy) * follow(9, dt);
    this.annoyance = Math.max(0, this.annoyance - dt * 0.55);
    this.curiosity = Math.max(0, this.curiosity - dt * m.curiosityDecay);
    this.wakeStartle = Math.max(0, this.wakeStartle - dt * 2.4);
    this.scrollFlash = Math.max(0, this.scrollFlash - dt * 2.6);
    this.kbBounce = Math.max(0, this.kbBounce - dt * 15);
    this.tailFlick = Math.max(0, this.tailFlick - dt * 1.6);

    for (let i = this.bubbles.length - 1; i >= 0; i--) {
      if (now - this.bubbles[i].at > this.bubbles[i].life) this.bubbles.splice(i, 1);
    }
    this.layoutBubbles();
    for (const b of this.bubbles) {
      const age = (now - b.at) / b.life;
      b.x += (b.tx - b.x) * follow(18, dt);
      b.y += (b.ty - age * 10 - b.y) * follow(16, dt);
    }
    for (let i = this.badges.length - 1; i >= 0; i--) {
      if (now - this.badges[i].at > this.badges[i].life) this.badges.splice(i, 1);
    }
    for (let i = this.agentMessages.length - 1; i >= 0; i--) {
      if (now - this.agentMessages[i].at > this.agentMessages[i].life) this.agentMessages.splice(i, 1);
    }

    for (const [id, anim] of this.keyAnims) {
      if (!anim.pressed) {
        anim.amount -= dt * KEY_DECAY_PER_S;
        if (anim.amount <= 0) this.keyAnims.delete(id);
      }
    }

    // 静息收尾：到了原本该睡着的时刻掷一次骰子，要么照常睡，要么掏出手机一直刷到输入唤醒。
    if (!this.paused && this.restEndChoice === null && this.phonePhase === "idle" && now - this.lastInputAt > SLEEP_AFTER_MS) {
      if (Math.random() < m.phoneEndChance) {
        this.restEndChoice = "phone";
        this.startPhone(now, true);
      } else {
        this.restEndChoice = "sleep";
      }
    }
    const wantSleep = now - this.lastInputAt > SLEEP_AFTER_MS && !this.paused && this.phonePhase === "idle" ? 1 : 0;
    this.sleepAmount += (wantSleep - this.sleepAmount) * follow(wantSleep > this.sleepAmount ? 1.5 : 6.5, dt);
    this.sleepAmount = clamp(this.sleepAmount, 0, 1);

    if (now > this.nextBlinkAt) {
      this.blinkPhase = 1;
      this.nextBlinkAt = now + 2_600 + Math.random() * 3_800 + this.sleepAmount * 6_000;
    }
    this.blinkPhase = Math.max(0, this.blinkPhase - dt / 0.13);

    if (!this.paused && now > this.nextFidgetAt && this.sleepAmount < 0.2) {
      this.headTilt.kick((Math.random() - 0.5) * m.fidget);
      this.nextFidgetAt = now + 9_000 + Math.random() * 8_000;
    }

    this.bodyBob.step(dt);
    this.squash.step(dt);
    this.headTilt.step(dt);

    this.earPerk.tune(m.perkStiffness, m.perkDamping);
    this.headTilt.tune(m.tiltStiffness, m.tiltDamping);
    const perkTarget =
      m.energy * this.energy * (1 - this.annoyance) +
      m.curiosity * this.curiosity -
      m.annoyance * this.annoyance -
      m.sleep * this.sleepAmount;
    this.earPerk.step(dt, perkTarget);
    this.earFlick.L = Math.max(0, this.earFlick.L - dt * m.flickDecay);
    this.earFlick.R = Math.max(0, this.earFlick.R - dt * m.flickDecay);

    this.groove += dt * (1.2 + this.energy * 7);
    this.tailPhase += dt * 0.9;
    this.breath = Math.sin(this.now / 900) * 1.6 * (1 - this.sleepAmount * 0.6);
    // 静息回正因子：输入停下 gazeRestDelay 秒后开始松开，再过 gazeRestRamp 秒完全回正 —— 一段
    // 渐进过程，不是开关。眼神和身体倾斜共用它：交互时恒为 0，静息时到 1，两者一起回中。
    // 提前到这里算，是因为下面的 leanTarget 也要用当帧的因子，保持两条通道逐帧一致。
    const idleMs = now - this.lastInputAt;
    const wantRest = this.paused ? 0 : smoothstep(m.gazeRestDelay * 1000, (m.gazeRestDelay + m.gazeRestRamp) * 1000, idleMs);
    this.restGaze += (wantRest - this.restGaze) * follow(m.gazeGlanceRate, dt);
    const mouseActive = now - this.lastMouseMoveAt < MOUSE_HOLD_MS && !this.paused;
    const mouseSeat = this.mouseSeat();
    // The reach is gated by the paw actually sitting on the plate, not by MOUSE_HOLD_MS:
    // that flag stays true for 2.2s after the last pointer move, which held the body leaned
    // while both paws were already back on the keys.
    const onPlate = mouseActive && this.paws[this.mousePaw].mode === "mouse";
    // The direction follows whichever screen side the mirrored plate sits on; it can
    // hardcode one because only its keyboard flips.
    const seatSign = mouseSeat.x < CAT.cx ? -1 : 1;
    // 身体侧倾和眼神共用 restGaze：交互时 (1-restGaze)=1，倾斜照旧跟随光标/够鼠标；静息回正时
    // 趋于 0，光标位置分量与够鼠标分量一起平滑归零，身体不再留着最后鼠标位置那一歪。
    const leanTarget =
      ((this.cursorNX - 0.5) * m.leanCursor * (onPlate ? m.leanMouseCursorDamp : 1) +
        (onPlate ? seatSign * m.leanMouse : 0)) *
      (1 - this.restGaze);
    this.spineLean = this.leanSpring.step(dt, leanTarget);

    this.mouseOffset.x += (this.mouseOffset.tx - this.mouseOffset.x) * follow(28, dt);
    this.mouseOffset.y += (this.mouseOffset.ty - this.mouseOffset.y) * follow(28, dt);

    // Runs two gaze bases and blends them by how close the cursor is to the pet
    // The window basis is a straight line from the eye to the pointer,
    // The screen basis keeps a pet parked in a screen corner from rolling its eyes at the opposite
    // corner forever. Both read the raw cursor, not the mirrored plate. `cursorOverCat` is not
    // ported: our window is the 420x440 stage, so a pointer anywhere on the cat already lands
    // inside the near edge of the halo.
    const localDx = this.cursorRelX - CAT.cx / DESIGN_W;
    const localDy = this.cursorRelY - (CAT.topY + 0.24 * CAT.height) / DESIGN_H;
    const localGx = Math.tanh(localDx * m.gazeLocalGainX);
    const localGy = Math.tanh(localDy * m.gazeLocalGainY);
    let gx = localGx;
    let gy = localGy;
    if (this.eyeGazeMode === "screen") {
      const gazeDx = clamp((this.cursorNX - 0.5) * 2, -1, 1);
      const gazeDy = clamp((this.cursorNY - 0.5) * 2, -1, 1);
      const screenGx = Math.tanh(gazeDx * 1.15);
      const screenGy = Math.tanh(gazeDy * (gazeDy < 0 ? 0.85 : 1.05));
      const localBlend = 1 - smoothstep(m.gazeHaloNear, m.gazeHaloFar, Math.hypot(localDx, localDy));
      gx = screenGx * (1 - localBlend) + localGx * localBlend;
      gy = screenGy * (1 - localBlend) + localGy * localBlend;
    }
    // 静息眼神：restGaze 已在上面算好，与身体侧倾共用同一个因子。交互时恒为 0，上面算出的
    // gx/gy 原样喂弹簧，和改动前逐字节一致；静息时趋于 1，眼神平滑回中。
    // 弹簧刚度、脸转增益、屏幕/窗口两套 basis 都不动。
    this.updatePhone(dt, now);

    // 静息随机动作：每次排期随机挑「瞟一眼」或「歪头」（AI 状态歪头同款角度，独立累加）；
    // 刷手机是独立的一集，期间暂停这套瞟视/歪头调度，收完再重新排。
    // 两者共用 nextIdleAt 一个钟；睡着时不排新动作，回中交给 drawFace 的 (1 - sleepAmount)。
    // 瞟视从 glanceSpots 里随机挑一处场景目标，转换器保证转的角度和光标停在那儿时一致。
    const idleRest = !this.paused && this.sleepAmount < 0.2 && this.restGaze > 0.6;
    if (idleRest && this.phonePhase === "idle") {
      if (this.phoneNextAt < 0) {
        this.phoneNextAt = now + (m.phoneAfterRestMin + Math.random() * m.phoneAfterRestSpan) * 1000;
      } else if (now >= this.phoneNextAt) {
        if (Math.random() < m.phoneChance) this.startPhone(now);
        else this.phoneNextAt = Number.POSITIVE_INFINITY;
      }
    }
    if (idleRest && this.phonePhase === "idle") {
      if (this.nextIdleAt < 0) {
        // 刚进入静息：先空一段再触发第一个动作
        this.nextIdleAt = now + (m.gazeGlanceEveryMin + Math.random() * m.gazeGlanceEverySpan) * 1000;
      } else if (now > this.nextIdleAt) {
        if (Math.random() < m.idleTiltChance) {
          // 歪头：随机一侧，保持 idleTiltHold 秒后回正；同时把目光收回正中
          this.glanceTarget.x = 0;
          this.glanceTarget.y = 0;
          this.idleTiltTarget = (Math.random() < 0.5 ? -1 : 1) * m.idleTiltAngle;
          this.idleUntil = now + m.idleTiltHold * 1000;
        } else {
          const spots = this.glanceSpots();
          const target = this.gazeAt(spots[Math.floor(Math.random() * spots.length)]);
          this.glanceTarget.x = target.x;
          this.glanceTarget.y = target.y;
          this.idleTiltTarget = 0;
          this.idleUntil = now + m.gazeGlanceHold * 1000;
        }
        // 收势之后再排下一次：hold + min~max gap，两次动作中间一定有一段回正的平静期
        this.nextIdleAt = this.idleUntil + (m.gazeGlanceEveryMin + Math.random() * m.gazeGlanceEverySpan) * 1000;
      }
    } else if (this.restGaze < 0.05 || this.paused || this.sleepAmount >= 0.2) {
      // 输入打断静息（或睡着/暂停）：清掉未完成的瞟视/歪头排期，下次静息从正前方重新计时。
      // 手机不在这里收：输入打断走 markInput 的快速淡出，暂停走 setPaused 的立即收起，
      // 否则预览里直接 triggerPhone（restGaze 还是 0）会被第一帧就取消。
      if (this.paused || this.sleepAmount >= 0.2) {
        if (this.phonePhase !== "idle") this.cancelPhone();
      }
      this.glanceTarget.x = 0;
      this.glanceTarget.y = 0;
      this.idleTiltTarget = 0;
      this.nextIdleAt = -1;
      this.phoneNextAt = -1;
    }
    if (now > this.idleUntil) {
      this.glanceTarget.x = 0;
      this.glanceTarget.y = 0;
      this.idleTiltTarget = 0;
    }
    this.glance.x += (this.glanceTarget.x - this.glance.x) * follow(m.gazeGlanceRate, dt);
    this.glance.y += (this.glanceTarget.y - this.glance.y) * follow(m.gazeGlanceRate, dt);
    this.idleTilt += (this.idleTiltTarget - this.idleTilt) * follow(m.idleTiltRate, dt);

    /* 打字注视：敲键时目光直接落到键盘，而不是先弹回停住的鼠标再慢慢下移。
       `typingNow` 用「有键按着 / 刚松开 KEY_RECENT_MS 内」这个即时信号，不用慢热的 energy——
       否则从静息态起手的第一键只刷新 lastInputAt，restGaze 松开的几帧里目光会先回到光标，
       读成「瞥了一眼鼠标」。所以上升沿直接就位（看键盘是打字的第一反应），只有抬起才平滑。
       鼠标在用（mouseActive）或睡着时不触发，交互跟随保持原样。 */
    const lastKeyAt = this.keyTimes.length ? this.keyTimes[this.keyTimes.length - 1] : -1e9;
    const typingNow = this.heldByKey.size > 0 || now - lastKeyAt < KEY_RECENT_MS;
    const keyTarget = this.gazeAt({ x: this.kbCx, y: KB.cy });
    const wantType =
      !this.paused && !mouseActive && this.sleepAmount < 0.2 && typingNow
        ? clamp(m.typeGazeGain, 0, 1)
        : 0;
    this.typeLook =
      wantType > this.typeLook
        ? wantType // 按下即就位，第一帧就看向键盘
        : this.typeLook + (wantType - this.typeLook) * follow(m.typeGazeRate, dt);

    // 三层叠加：光标 basis → 静息瞟视 → 打字看下，之后刷手机时再把目光压到屏幕上。
    let lookX = lerp(gx, this.glance.x, this.restGaze);
    let lookY = lerp(gy, this.glance.y, this.restGaze);
    lookX = lerp(lookX, keyTarget.x, this.typeLook);
    lookY = lerp(lookY, keyTarget.y, this.typeLook);
    if (this.phoneLook > 0.001) {
      const phoneAim = this.gazeAt({ x: PHONE.x, y: PHONE.y + 2 });
      lookX = lerp(lookX, phoneAim.x, this.phoneLook);
      lookY = lerp(lookY, phoneAim.y, this.phoneLook);
    }
    this.eyeLookX = clamp(this.eyeXSpring.step(dt, lookX), -1.05, 1.05);
    this.eyeLookY = clamp(this.eyeYSpring.step(dt, lookY), -1.05, 1.05);
    this.faceTurnX = this.faceTurnSpring.step(dt, lookX * 5.2 + this.spineLean * 8.0);
    for (const b of Object.keys(this.mousePress)) {
      this.mousePress[b] = Math.max(0, this.mousePress[b] - dt * 6);
    }

    for (const paw of [this.paws.L, this.paws.R]) {
      // The paw machine: a held key pins the paw to its cap;
      // after the lift the paw lingers on the key, then branches by which hand moved last;
      // The curled typing rest expires to idle; the pointer paw stays while the pointer does.
      const held = paw.key !== null && this.isKeyHeld(paw.key.id);
      if (held) {
        paw.mode = "poke";
        paw.pokeTime = Math.min(paw.pokeTime + dt, 0.1);
      } else if (paw.mode === "poke") {
        paw.pokeTime += dt;
        if (paw.pokeTime > 0.13) {
          // Only the mouse-side paw may follow the pointer after a release
          //.
          /* 这里**不能**再带 `now - lastMouseMoveAt < MOUSE_RECENT_MS`（原本有，
             450ms）。它的意思是"最近碰过鼠标"就算还在用鼠标，于是敲完一个字、爪子从
             键帽抬起 0.13s 后自己飞回指针 —— 用户要的恰恰相反：**只有一次新的鼠标
             移动**才把爪子放回指针。现在只有鼠标键真的按着（拖拽中）才留在指针上，
             其余一律落回身前（打字中 curled / 打完 idle）。 */
          if (paw.side === this.mousePaw && (this.mouseHeld.left || this.mouseHeld.right)) {
            paw.mode = "mouse";
          } else if (now - lastKeyAt < KEY_RECENT_MS || this.heldByKey.size > 0) {
            paw.mode = "curled";
          } else {
            paw.mode = "idle";
          }
        }
      }
      if (paw.mode === "mouse" && !(this.mouseHeld.left || this.mouseHeld.right || mouseActive)) {
        paw.mode = "idle";
      }
      if (paw.mode === "curled" && now - lastKeyAt > CURL_IDLE_MS && this.heldByKey.size === 0) {
        paw.mode = "idle";
      }
      /* 这里**没有** "idle 就立刻回到 mouse" 的规则： 只让输入事件（指针移动、
         按下、滚轮）把爪子放上指针，帧循环里从不主动
         抓回去。原来那条 `idle && mouseActive → mouse` 会让爪子在 poke 释放后、指针
         仍在 2.2s 活跃窗口内时立刻弹回鼠标，而不是像原实现那样落在身前。 */

      if (paw.mode === "idle") {
        // The idle rest: spine base, paws folded in front of the belly.
        const b = this.spinePoint(1);
        paw.tx = b.x + (paw.side === "L" ? -19 : 19);
        paw.ty = b.y;
      } else if (paw.mode === "curled") {
        // The curled typing rest: a touch higher on the spine,
        // hovering with a per-side alternating bob driven by typing energy.
        const b = this.spinePoint(0.84);
        paw.tx = b.x + (paw.side === "L" ? -24 : 24);
        paw.ty =
          b.y + Math.sin((now / 1000) * 12 + (paw.side === "L" ? 0 : Math.PI)) * (1.5 + this.energy * 2);
      } else if (paw.mode === "mouse") {
        // The paw sits just inside the plate on the board-facing side; the rigid
        // rotation turns that nudge with the seat.
        const toward = this.kbFacing === "cat" ? 1 : -1;
        paw.tx = mouseSeat.x + 3 * toward + this.mouseOffset.x * 0.75;
        paw.ty = mouseSeat.y - 2 * toward + this.mouseOffset.y * 0.5;
      } else if (paw.mode === "phone") {
        const target = this.phonePawTarget(paw.side);
        paw.tx = target.x;
        paw.ty = target.y;
      }
      const rate =
        paw.mode === "poke"
          ? 42
          : paw.mode === "mouse"
            ? 32
            : paw.mode === "phone"
              ? 34
              : paw.mode === "curled"
                ? 30
                : 26;
      const k = follow(rate, dt);
      paw.x += (paw.tx - paw.x) * k;
      paw.y += (paw.ty - paw.y) * k;
      // The rest blend: leaving rest zeroes the weight in one
      // frame so an extending arm is fully opaque instead of double-exposing with the seated
      // leg lines, and returning only starts once the paw is back within 14px of its rest spot.
      if (paw.mode !== "idle") {
        paw.idleWeight = 0;
      } else {
        const dist = Math.hypot(paw.tx - paw.x, paw.ty - paw.y);
        const wantIdle = paw.idleWeight > 0.25 || dist < 14 ? 1 : 0;
        paw.idleWeight += (wantIdle - paw.idleWeight) * follow(32, dt);
        if (paw.idleWeight > 0.992) paw.idleWeight = 1;
        else if (paw.idleWeight < 0.008) paw.idleWeight = 0;
      }
      paw.dip = Math.max(0, paw.dip - dt * 4.5);
    }

    const head = this.spinePoint(PET_PARAMS.shape.headT);
    this.headX = head.x;
    this.headY = head.y;
    this.moodTilt += (this.moodTiltTarget - this.moodTilt) * follow(6, dt);
    this.headAngle =
      this.headTilt.x * m.tiltGain +
      this.moodTilt +
      this.idleTilt +
      this.phoneTilt +
      this.spineLean * 0.085 -
      this.wakeStartle * 0.05;
  }

  /** 缓动后的出现程度，0..1；取出时的滑入和画面透明度都用它，爪子也按同一份数值对准。 */
  private phonePresence(): number {
    const a = clamp(this.phoneAmount, 0, 1);
    return 1 - Math.pow(1 - a, 3);
  }

  /** 手机屏幕打在猫身上的冷光强度：呼吸微闪 + 上划时亮一下。脸部反光与眼睛反光共用。 */
  private phoneLight(): number {
    if (this.phoneAmount <= 0.001) return 0;
    const p = this.phonePresence();
    const pulse = 0.88 + 0.1 * Math.sin(this.now / 420) + 0.1 * this.phoneSwipeProgress(this.now);
    return clamp(p * pulse, 0, 1);
  }

  /** 右爪上划的进度：按下→上滑→停一下→松开回位，0..1。 */
  private phoneSwipeProgress(now: number): number {
    if (this.phoneSwipeAt < 0) return 0;
    const dur = PET_PARAMS.motion.phoneSwipeTime * 1000;
    if (dur <= 0) return 0;
    const p = (now - this.phoneSwipeAt) / dur;
    if (p <= 0 || p >= 1) return 0;
    if (p < 0.36) return smoothstep(0, 0.36, p);
    if (p < 0.66) return 1;
    return 1 - smoothstep(0.66, 1, p);
  }

  /** 双爪在手机上的落点：左爪托住左下侧边缘；右爪绕到机身后方（屏幕那侧）贴右侧，
   *  上划时沿屏幕往上带。坐标跟着手机的倾斜与前后透视一起投。 */
  private phonePawTarget(side: "L" | "R"): Point {
    const swipe = side === "R" ? this.phoneSwipeProgress(this.now) : 0;
    const lx = side === "L" ? -(PHONE.w / 2 - 1) : PHONE.w / 2 + 1.5 - swipe * 1.5;
    const ly = side === "L" ? 25 : 26 - swipe * 28;
    return phonePoint(lx, ly, phoneSlide(this.phonePresence()));
  }

  private startPhone(now: number, linger = false) {
    const m = PET_PARAMS.motion;
    this.phonePhase = "raise";
    this.phoneAmount = 0;
    this.phoneLowerFast = false;
    this.phoneLinger = linger;
    this.phoneUntil = 0;
    this.phoneNextAt = Number.POSITIVE_INFINITY;
    this.phoneSwipeAt = -1;
    this.phoneScroll = 0;
    this.phoneScrollTarget = 0;
    this.phoneTiltTarget = (Math.random() < 0.5 ? -1 : 1) * m.phoneTilt;
    this.phoneNextSwipeAt = now + (m.phoneSwipeMin + Math.random() * m.phoneSwipeSpan) * 1000;
    // 掏出手机时先收掉静息瞟视/歪头的目标和排期，收完再重新排。
    this.glanceTarget.x = 0;
    this.glanceTarget.y = 0;
    this.idleTiltTarget = 0;
    this.idleUntil = 0;
    this.nextIdleAt = -1;
    for (const paw of [this.paws.L, this.paws.R]) {
      paw.mode = "phone";
      paw.key = null;
      paw.pokeTime = 0;
    }
  }

  private lowerPhone(_now: number, fast: boolean) {
    if (this.phonePhase === "idle") return;
    if (this.phonePhase === "lower") {
      if (fast) this.phoneLowerFast = true;
      return;
    }
    this.phonePhase = "lower";
    this.phoneLowerFast = fast;
    this.phoneTiltTarget = 0;
    this.phoneNextAt = Number.POSITIVE_INFINITY;
    for (const paw of [this.paws.L, this.paws.R]) {
      if (paw.mode === "phone") paw.mode = "idle";
    }
  }

  private finishPhone(now: number) {
    const m = PET_PARAMS.motion;
    this.phonePhase = "idle";
    this.phoneAmount = 0;
    this.phoneSwipeAt = -1;
    this.phoneTiltTarget = 0;
    this.phoneNextAt = Number.POSITIVE_INFINITY;
    this.phoneLinger = false;
    // 收尾手机不是被输入打断（例如拖拽窗口收起）时，下一步转去睡觉，不反复重开。
    if (this.restEndChoice === "phone") this.restEndChoice = "sleep";
    // 收起后把瞟视/歪头重新排一期，不沿用手机开始前的旧时刻。
    this.nextIdleAt = now + (m.gazeGlanceEveryMin + Math.random() * m.gazeGlanceEverySpan) * 1000;
  }

  /** 立即收起（暂停、离开静息等），不走淡出。 */
  private cancelPhone() {
    this.phonePhase = "idle";
    this.phoneAmount = 0;
    this.phoneLowerFast = false;
    this.phoneLinger = false;
    this.phoneSwipeAt = -1;
    this.phoneScroll = 0;
    this.phoneScrollTarget = 0;
    this.phoneTilt = 0;
    this.phoneTiltTarget = 0;
    this.phoneLook = 0;
    this.phoneUntil = 0;
    this.phoneNextAt = -1;
    for (const paw of [this.paws.L, this.paws.R]) {
      if (paw.mode === "phone") paw.mode = "idle";
    }
  }

  private updatePhone(dt: number, now: number) {
    const m = PET_PARAMS.motion;
    const wantLook = this.phonePhase === "idle" ? 0 : 1;
    this.phoneLook += (wantLook - this.phoneLook) * follow(this.phonePhase === "lower" ? 16 : 12, dt);
    if (this.phoneLook < 0.001 && wantLook === 0) this.phoneLook = 0;
    this.phoneTilt += (this.phoneTiltTarget - this.phoneTilt) * follow(5, dt);
    this.phoneScroll += (this.phoneScrollTarget - this.phoneScroll) * follow(10, dt);
    if (this.phoneSwipeAt >= 0 && now - this.phoneSwipeAt > PET_PARAMS.motion.phoneSwipeTime * 1000) {
      this.phoneSwipeAt = -1;
    }

    if (this.phonePhase === "idle") return;

    if (this.phonePhase === "raise") {
      this.phoneAmount = Math.min(1, this.phoneAmount + dt / PHONE_RAISE_S);
      if (this.phoneAmount >= 1) {
        this.phoneAmount = 1;
        this.phonePhase = "browse";
        // 收尾手机不设时限，一直刷到输入唤醒；普通一集按停留时长自动收起。
        this.phoneUntil = this.phoneLinger
          ? Number.POSITIVE_INFINITY
          : now + (m.phoneHoldMin + Math.random() * m.phoneHoldSpan) * 1000;
        this.phoneNextSwipeAt = now + (m.phoneSwipeMin + Math.random() * m.phoneSwipeSpan) * 1000;
      }
      return;
    }

    if (this.phonePhase === "browse") {
      if (now >= this.phoneUntil) {
        this.lowerPhone(now, false);
        return;
      }
      // 到点先排下一次机会：每次只是掷一次是否上划，抽不中就继续看。
      if (now >= this.phoneNextSwipeAt) {
        this.phoneNextSwipeAt = now + (m.phoneSwipeMin + Math.random() * m.phoneSwipeSpan) * 1000;
        // 留出完整一次上划的时长再收机，避免滑到一半被收回打断。
        if (Math.random() < m.phoneSwipeChance && now <= this.phoneUntil - (m.phoneSwipeTime * 1000 + 80)) {
          this.phoneSwipeAt = now;
          this.phoneScrollTarget += 28 + Math.random() * 10;
          if (Math.random() < 0.3) {
            if (Math.random() < 0.5) this.earFlick.L = 1;
            else this.earFlick.R = 1;
          }
          if (Math.random() < 0.35) this.tailFlick = Math.min(1, this.tailFlick + 0.2);
        }
      }
      return;
    }

    const dur = this.phoneLowerFast ? PHONE_ABORT_LOWER_S : PHONE_LOWER_S;
    this.phoneAmount = Math.max(0, this.phoneAmount - dt / dur);
    if (this.phoneAmount <= 0) this.finishPhone(now);
  }

  /** t=0 ear tips, t=1 the desk. Everything above the neck shears sideways with
   *  The lean and sinks with sleep, which is what makes the loaf breathe. */
  private spinePoint(t: number): Point {
    const u = 1 - t;
    const shear = u * u * (3 - 2 * u);
    const lean = this.spineLean * 46 * shear + Math.sin(this.groove) * this.energy * 3.4 * shear;
    /* 前倾按键：活跃时上半身**持续**往下压，不是敲一下弹一下（那归 bodyBob / squash 管）。
       两个源各自对应一种输入：|spineLean| 是伸手去够鼠标时的侧倾，energy 是连着敲键的
       活跃度——光标居中时 lean 可以接近 0，但打字照样要压低身子。两者都已由各自的
       弹簧 / follow 平滑过，这里不再加弹簧。乘 shear ⇒ 头顶沉得最多、臀部留在桌面，
       读成"上半身凑向键盘"；前爪目标固定在键帽上，所以臂会相应变长，正是探身去按。 */
    const m = PET_PARAMS.motion;
    const crouch = Math.abs(this.spineLean) * m.leanCrouch + this.energy * m.typeCrouch;
    const hunch =
      (this.bodyBob.x * 3.2 + this.breath + this.squash.x * 6.5 + this.sleepAmount * 16.5 + crouch) * shear;
    return { x: CAT.cx + lean, y: CAT.topY + t * CAT.height + hunch };
  }

  private draw() {
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.ctx.canvas.width, this.ctx.canvas.height);
    const vt = this.getViewportTransform();
    ctx.setTransform(vt.scale, 0, 0, vt.scale, vt.offsetX, vt.offsetY);
    // Everything draws fully opaque; window-level transparency is a single CSS
    // opacity on the canvas, so overlapping fills can
    // never stack seams.
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    if (this.show.desk) {
      this.drawMouse(ctx);
      this.drawKeyboard(ctx);
    }
    this.emit("behind-cat");
    if (this.show.cat) {
      this.drawTail(ctx);
      this.drawCat(ctx);
      // Paints the seated leg lines inside drawPaw, i.e. after the body fill
      //; drawing them before it buried them under the torso.
      this.drawIdleLegs(ctx);
      // 手机盖在躯干和腿线上、左臂之前：右臂绕到屏幕那侧（机身后方），先画再盖手机，
      // 右爪自然被机身挡住、只从边缘露出来；左爪压在外面扶住左下缘。
      // 屏幕反光先于手机画，只落在猫身上；手机自身背面不发光。
      if (this.phoneAmount > 0.001) {
        this.drawPhoneGlow(ctx);
        this.drawArms(ctx, "R");
        this.drawPhone(ctx);
        this.drawArms(ctx, "L");
      } else {
        this.drawArms(ctx);
      }
    }
    this.emit("over-desk");
    if (this.show.desk) {
      this.drawKeyBubbles(ctx);
      this.drawMouseBadges(ctx);
    }
    if (this.show.cat && this.sleepAmount > 0.55) this.drawZzz(ctx);
    if (this.show.cat) this.drawAgentMessages(ctx);
    ctx.globalAlpha = 1;
  }

  private roundRect(x: number, y: number, w: number, h: number, r: number) {
    const ctx = this.ctx;
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  /** Far edge narrower than the near edge: the board lying flat on the desk. */
  private trapezoid(topHalfW: number, botHalfW: number, topY: number, botY: number, r: number) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(-topHalfW + r, topY);
    ctx.lineTo(topHalfW - r, topY);
    ctx.quadraticCurveTo(topHalfW, topY, topHalfW + 1, topY + r);
    ctx.lineTo(botHalfW, botY - r);
    ctx.quadraticCurveTo(botHalfW, botY, botHalfW - r, botY);
    ctx.lineTo(-botHalfW + r, botY);
    ctx.quadraticCurveTo(-botHalfW, botY, -botHalfW, botY - r);
    ctx.lineTo(-topHalfW - 1, topY + r);
    ctx.quadraticCurveTo(-topHalfW, topY, -topHalfW + r, topY);
    ctx.closePath();
  }

  private drawKeyboard(ctx: CanvasRenderingContext2D) {
    const padX = 7;
    const padY = 6;
    const innerW = KB.w - padX * 2;
    const innerH = KB.h - padY * 2;
    const halfH = KB.h / 2;
    const rowH = innerH / BOARD_ROWS;
    const unitW = innerW / BOARD_UNITS;
    const gap = 0.9;
    const widthScale = (y: number) => 0.995 + (0.08 * y) / KB.h;
    const topHalfW = (KB.w * widthScale(-halfH)) / 2;
    const botHalfW = KB_HALF;

    ctx.save();
    ctx.translate(this.kbCx, KB.cy + this.kbBounce * 1.1);
    ctx.rotate(this.kbTilt);

    ctx.fillStyle = KB_SHADOW;
    this.trapezoid(topHalfW, botHalfW, -halfH + 3.5, halfH + 5.5, 6.5);
    ctx.fill();

    ctx.fillStyle = KB_SHELL;
    this.trapezoid(topHalfW, botHalfW, -halfH, halfH, 6.5);
    ctx.fill();
    ctx.strokeStyle = KB_SHELL_EDGE;
    ctx.lineWidth = 1.1;
    ctx.stroke();

    ctx.fillStyle = KB_PLATE;
    this.trapezoid(topHalfW - 5, botHalfW - 5, -halfH + 4, halfH - 4, 3.5);
    ctx.fill();

    for (const key of KEYS) {
      const anim = this.keyAnims.get(key.id);
      const press = anim ? anim.amount : 0;
      const rowTop = this.kbFacing === "cat" ? BOARD_ROWS - key.row - 1 : key.row;
      const uStart = this.kbFacing === "cat" ? BOARD_UNITS - key.u - key.w : key.u;
      const depthScale = 0.94 + ((rowTop + 0.5) / BOARD_ROWS) * 0.09;
      const x = (-innerW / 2 + uStart * unitW + gap * 0.5) * depthScale;
      const w = key.w * unitW - gap;
      const rowY = -innerH / 2 + rowTop * rowH + gap * 0.5;
      const y = rowY + press * 2.0;
      const h = rowH - gap - 0.8;

      const mod = key.kind !== "char";
      let top = mod ? CAP_TOP_MOD : CAP_TOP;
      let side = mod ? CAP_SIDE_MOD : CAP_SIDE;
      let ink = CAP_INK;
      if (press > 0.14) {
        top = this.skin.accentColor;
        side = ACCENT_SIDE;
        ink = CAP_INK_DOWN;
      } else if (key.orange) {
        top = CAP_TOP_ORANGE;
        side = CAP_SIDE_ORANGE;
        ink = "#ffffff";
      }

      // A sinking cap has to reveal the bare plate it left, or it reads as a slide.
      if (press > 0.01) {
        ctx.fillStyle = KB_PLATE;
        ctx.fillRect(x - 0.4, rowY - 0.4, w + 0.8, h + 3.8);
      }

      ctx.fillStyle = side;
      this.roundRect(x, y + 1.4, w, h, 1.8);
      ctx.fill();
      ctx.fillStyle = top;
      this.roundRect(x, y, w, h - 0.9, 1.8);
      ctx.fill();

      const legend = key.label;
      if (!legend) continue;
      const isWideWord = legend.length >= 3;
      // The legend sizes, scaled down for our 15.6px unit vs its 16.8px one.
      const fontSize = isWideWord ? 5.2 : legend.length === 2 ? 5.9 : 7.2;
      ctx.save();
      ctx.translate(x + w * 0.5, y + (h - 0.9) * 0.5);
      if (this.kbFacing === "cat") ctx.rotate(Math.PI);
      ctx.font = `700 ${fontSize}px "Segoe UI", system-ui, sans-serif`;
      ctx.fillStyle = ink;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(legend, 0, 0, w * 0.86);
      ctx.restore();
    }

    ctx.restore();
  }

  private drawKeyBubbles(ctx: CanvasRenderingContext2D) {
    for (const b of this.bubbles) {
      const t = Math.min(1, (this.now - b.at) / b.life);
      let scale = 1;
      if (t < 0.11) {
        scale = 0.62 + Math.sin((t / 0.11) * Math.PI * 0.65) * 0.44;
      } else if (t > 0.76) {
        scale = 1 - ((t - 0.76) / 0.24) * 0.1;
      }
      const alpha = t < 0.72 ? 1 : Math.max(0, 1 - (t - 0.72) / 0.28);

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(b.x, b.y);
      ctx.rotate(b.rot);
      ctx.scale(scale, scale);

      ctx.font = '700 12px "Segoe UI", system-ui, sans-serif';
      const boxW = b.isSpace ? 40 : Math.max(24, ctx.measureText(b.label).width + 13);
      const boxH = 24;
      const bx = -boxW / 2;
      const by = -boxH / 2;

      ctx.fillStyle = BUBBLE_SIDE;
      this.roundRect(bx, by + 2.2, boxW, boxH, 5.5);
      ctx.fill();

      ctx.fillStyle = BUBBLE_FACE;
      ctx.strokeStyle = BUBBLE_EDGE;
      ctx.lineWidth = 1.05;
      this.roundRect(bx, by, boxW, boxH - 1.3, 5.5);
      ctx.fill();
      ctx.stroke();

      if (b.isSpace) {
        ctx.strokeStyle = BUBBLE_SPACE;
        ctx.lineWidth = 1.55;
        ctx.beginPath();
        ctx.moveTo(-9, -1);
        ctx.lineTo(-9, 2);
        ctx.lineTo(9, 2);
        ctx.lineTo(9, -1);
        ctx.stroke();
      } else {
        ctx.fillStyle = BUBBLE_INK;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(b.label, 0, -0.5);
      }
      ctx.restore();
    }
  }

  private drawMouseBadges(ctx: CanvasRenderingContext2D) {
    for (let i = 0; i < this.badges.length; i++) {
      const b = this.badges[i];
      const t = Math.min(1, (this.now - b.at) / b.life);
      let scale = 1;
      if (t < 0.14) {
        scale = 0.65 + Math.sin((t / 0.14) * Math.PI * 0.65) * 0.42;
      } else if (t > 0.72) {
        scale = 1 - ((t - 0.72) / 0.28) * 0.12;
      }
      const alpha = t < 0.68 ? 1 : Math.max(0, 1 - (t - 0.68) / 0.32);
      const liftY = t * 14 + (this.badges.length - 1 - i) * 18;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(b.x, b.y - liftY);
      ctx.scale(scale, scale);

      ctx.fillStyle = BADGE_SIDE;
      this.roundRect(-17, -7.9, 34, 19, 5);
      ctx.fill();
      ctx.fillStyle = b.color;
      ctx.strokeStyle = BADGE_EDGE;
      ctx.lineWidth = 1;
      this.roundRect(-17, -9.5, 34, 18, 5);
      ctx.fill();
      ctx.stroke();

      ctx.font = '800 9.5px "Segoe UI", system-ui, sans-serif';
      ctx.fillStyle = b.label === "RMB" ? "#ffffff" : "#14161a";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(b.label, 0, -0.3);
      ctx.restore();
    }
  }

  /** One compact status pill above the head. The dark face keeps it readable on any wallpaper;
   *  The tone-coloured edge and matching text identify state without relying on the icon alone. */
  private drawAgentMessages(ctx: CanvasRenderingContext2D) {
    const msg = this.agentMessages[0];
    if (!msg) {
      this.agentBubbleBounds = null;
      return;
    }
    const elapsed = this.now - msg.at;
    // Absolute-time fades keep long-lived working pills visible immediately.
    const alpha = elapsed < 150
      ? elapsed / 150
      : elapsed > msg.life - 450
        ? Math.max(0, (msg.life - elapsed) / 450)
        : 1;
    if (alpha <= 0) {
      this.agentBubbleBounds = null;
      return;
    }

    ctx.font = '600 19px "Segoe UI", system-ui, sans-serif';
    let textW = 0;
    for (const line of msg.lines) textW = Math.max(textW, ctx.measureText(line).width);
    ctx.font = '600 19px "Segoe UI", system-ui, sans-serif';
    const sourceW = msg.source ? ctx.measureText(`${msg.source} · `).width : 0;
    const iconW = msg.emoji ? 31 : 0;
    const countW = msg.count > 1 ? 38 : 0;
    const padX = 17;
    const closeW = 28;
    const w = Math.min(440, Math.max(92, textW + sourceW + iconW + countW + closeW + padX * 2));
    const lineH = 27;
    const h = msg.lines.length * lineH + 18;
    const cx = clamp(this.headX + 26, w / 2 + 6, DESIGN_W - w / 2 - 6);
    const cy = Math.max(h / 2 + 5, this.headY - 96);
    const scale = 0.94 + Math.min(1, elapsed / 150) * 0.06;
    // 气泡是胶囊形，右端圆帽的圆心在 w/2 - h/2。关闭按钮按这个圆心摆，X 才落在圆帽正中；
    // 原先按固定右内边距推算，行数一多、圆帽变大，X 就不在圆心了。
    const closeX = w / 2 - h / 2;
    const closeY = 0;
    this.agentLayout = { cx, cy, scale, closeX: cx + closeX * scale, closeY: cy + closeY * scale, radius: 12 };
    const halfW = (w / 2) * scale;
    const halfH = (h / 2) * scale;
    this.agentBubbleBounds = [
      Math.max(0, (cx - halfW) / DESIGN_W),
      Math.max(0, (cy - halfH) / DESIGN_H),
      Math.min(1, (cx + halfW) / DESIGN_W),
      Math.min(1, (cy + halfH) / DESIGN_H)
    ];

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);
    ctx.shadowColor = "rgba(0,0,0,0.28)";
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 3;
    ctx.fillStyle = "rgba(20,22,28,0.9)";
    ctx.strokeStyle = msg.color;
    ctx.lineWidth = 1;
    this.roundRect(-w / 2, -h / 2, w, h, h / 2);
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.stroke();

    const tx = -w / 2 + padX;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    if (msg.emoji) {
      ctx.font = '20px "Segoe UI Emoji", system-ui, sans-serif';
      ctx.fillText(msg.emoji, tx, msg.lines.length === 1 ? 0.5 : -lineH / 2 + 0.5);
    }
    ctx.font = '600 19px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = msg.ink;
    for (let li = 0; li < msg.lines.length; li++) {
      const lineY = (li - (msg.lines.length - 1) / 2) * lineH + 0.5;
      if (li === 0 && msg.source) {
        ctx.fillStyle = msg.color;
        ctx.fillText(`${msg.source} · `, tx + iconW, lineY, sourceW);
        ctx.fillStyle = msg.ink;
      }
      ctx.fillText(msg.lines[li], tx + iconW + sourceW, lineY, w - iconW - sourceW - countW - closeW - padX * 2);
    }
    if (msg.count > 1) {
      ctx.fillStyle = msg.color;
      ctx.textAlign = "right";
      ctx.fillText(`×${msg.count}`, closeX - 18, msg.lines.length === 1 ? 0.5 : -lineH / 2 + 0.5);
    }
    ctx.strokeStyle = "rgba(255,255,255,0.72)";
    ctx.lineWidth = 1.8;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(closeX - 4.5, -4.5);
    ctx.lineTo(closeX + 4.5, 4.5);
    ctx.moveTo(closeX + 4.5, -4.5);
    ctx.lineTo(closeX - 4.5, 4.5);
    ctx.stroke();
    ctx.restore();
  }

  /** The mouse: light shell, split front plates, recessed wheel. Drawn in the
   *  plate's own frame (palm up, buttons down, L on the board side) and spun together
   * with the seat; never turns it. */
  private drawMouse(ctx: CanvasRenderingContext2D) {
    const seat = this.mouseSeat();
    const mx = seat.x + this.mouseOffset.x;
    const my = seat.y + this.mouseOffset.y;
    const rx = MOUSE.rx;
    const ry = MOUSE.ry;
    const dir = 1;
    const spin = this.kbFacing === "cat" ? 0 : Math.PI;
    const lPress = this.mousePress.left;
    const rPress = this.mousePress.right;
    const mPress = Math.max(this.mousePress.middle, this.scrollFlash);

    ctx.save();
    ctx.translate(mx, my);
    ctx.rotate(spin - 0.06);

    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.28)";
    // The shadow is a screen-space effect, so it stays below the plate when spun.
    ctx.shadowOffsetY = spin ? -3.5 : 3.5;
    ctx.fillStyle = MOUSE_BASE;
    ctx.beginPath();
    ctx.ellipse(0, 1.8, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    const palm = ctx.createLinearGradient(0, -ry, 0, 2);
    palm.addColorStop(0, "#ecece7");
    palm.addColorStop(1, "#f4f4f0");
    ctx.fillStyle = palm;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.beginPath();
    ctx.ellipse(0, 0, rx - 0.5, ry - 0.5, 0, 0, Math.PI * 2);
    ctx.clip();

    ctx.beginPath();
    ctx.moveTo(dir * 0, 0.5);
    ctx.quadraticCurveTo(dir * rx * 0.52, 0.4, dir * (rx + 2), -0.8);
    ctx.lineTo(dir * (rx + 2), ry + 2);
    ctx.lineTo(0, ry + 2);
    ctx.closePath();
    ctx.fillStyle = lPress > 0.08 ? BTN_LEFT : MOUSE_PLATE;
    ctx.fill();
    if (lPress > 0.08) {
      ctx.fillStyle = `rgba(18,22,28,${(0.18 * lPress).toFixed(3)})`;
      ctx.fillRect(0, -1, rx + 2, 3.8);
      ctx.fillRect(0, -1, 2.2, ry + 2);
    }

    ctx.beginPath();
    ctx.moveTo(-dir * (rx + 2), -0.8);
    ctx.quadraticCurveTo(-dir * rx * 0.52, 0.4, 0, 0.5);
    ctx.lineTo(0, ry + 2);
    ctx.lineTo(-dir * (rx + 2), ry + 2);
    ctx.closePath();
    ctx.fillStyle = rPress > 0.08 ? BTN_RIGHT : MOUSE_PLATE;
    ctx.fill();
    if (rPress > 0.08) {
      ctx.fillStyle = `rgba(18,22,28,${(0.18 * rPress).toFixed(3)})`;
      ctx.fillRect(-rx - 2, -1, rx + 2, 3.8);
      ctx.fillRect(-2.2, -1, 2.2, ry + 2);
    }

    ctx.strokeStyle = MOUSE_SEAM;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(-rx - 2, -0.8);
    ctx.quadraticCurveTo(0, 1.8, rx + 2, -0.8);
    ctx.stroke();

    ctx.strokeStyle = "rgba(42,45,52,0.66)";
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(0, 0.6);
    ctx.lineTo(0, ry + 1);
    ctx.stroke();

    ctx.fillStyle = WHEEL_HOUSING;
    this.roundRect(-2.5, 4.2, 5.0, 9.4, 2.5);
    ctx.fill();
    ctx.fillStyle = mPress > 0.12 ? BTN_MIDDLE : WHEEL_FACE;
    this.roundRect(-1.7, 5.0 + this.mousePress.middle * 0.8, 3.4, 7.6, 1.7);
    ctx.fill();

    // Notches ride the wheel so a scroll is visible as rotation, not just a glow.
    ctx.save();
    ctx.beginPath();
    ctx.rect(-1.7, 5.0, 3.4, 7.6);
    ctx.clip();
    ctx.strokeStyle = "rgba(255,255,255,0.45)";
    ctx.lineWidth = 0.8;
    for (let i = 0; i < 3; i++) {
      const ny = 5.0 + ((((this.wheelAngle * 3 + i * 2.5) % 7.6) + 7.6) % 7.6);
      ctx.beginPath();
      ctx.moveTo(-1.0, ny);
      ctx.lineTo(1.0, ny);
      ctx.stroke();
    }
    ctx.restore();

    ctx.font = '800 7.6px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    // The plate can be spun; the legends stay upright the way the keycaps' do.
    const legend = (text: string, lx: number, press: number, ink: string) => {
      ctx.save();
      ctx.translate(lx, 14.0 + press * 0.9);
      ctx.rotate(-spin);
      ctx.fillStyle = ink;
      ctx.fillText(text, 0, 0);
      ctx.restore();
    };
    legend("L", dir * 7.4, lPress, lPress > 0.12 ? CAP_INK_DOWN : "rgba(72,76,86,0.56)");
    legend("R", -dir * 7.4, rPress, rPress > 0.12 ? "#ffffff" : "rgba(72,76,86,0.56)");
    ctx.restore();

    ctx.strokeStyle = MOUSE_OUTLINE;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  /** The tail is drawn before the body, so its root disappears into the haunch
   *  and only the part past the silhouette shows. Resting pose is an S-hook that
   *  curls up and away from the desk; asleep it tucks down beside the hip. */
  /** The tail is one cubic; the drawing and the zone hit test both read it here
   *  so they can never disagree about where the tail actually is. */
  private tailCurve() {
    const hip = this.spinePoint(0.84);
    const sway = (1.4 + this.energy * 2.2) * (1 - this.sleepAmount * 0.85);
    const drift = Math.sin(this.tailPhase) * sway;
    const flick = Math.sin(this.tailFlick * Math.PI * 2) * 7.5 * this.tailFlick;
    const start = { x: hip.x + 56, y: hip.y - 2 + this.sleepAmount * 14 };
    let c1 = { x: start.x + 34, y: start.y + 4 + drift * 0.25 };
    let c2 = { x: start.x + 38, y: start.y - 34 + drift * 0.45 };
    let end = { x: start.x + 70, y: start.y - 35 + drift + flick };
    const s = this.sleepAmount;
    if (s > 0.01) {
      c1 = { x: lerp(c1.x, start.x + 42, s), y: lerp(c1.y, start.y + 14, s) };
      c2 = { x: lerp(c2.x, start.x + 54, s), y: lerp(c2.y, start.y + 28, s) };
      end = { x: lerp(end.x, start.x + 26, s), y: lerp(end.y, start.y + 26, s) };
    }
    return { start, c1, c2, end };
  }

  /** A crease at `alpha`, in the tone that belongs on whatever it is crossing. */
  private crease(alpha: number, onPatch = false): string {
    const [r, g, b] = onPatch && this.skin.pattern ? this.skin.pattern.crease : this.skin.crease;
    return `rgba(${r},${g},${b},${alpha})`;
  }

  /** Runs `paint` once on the bare coat and once inside the markings, so the caller can swap the
   *  crease tone. Segmenting by clip is the only way to keep one continuous line legible across a
   *  colour change. The masks are complementary: the second is the body with the markings taken
   *  out by the even-odd rule against a box that encloses the stage. */
  private paintOnCoat(paint: (onPatch: boolean) => void) {
    const pat = this.skin.pattern;
    const ctx = this.ctx;
    if (!pat) {
      paint(false);
      return;
    }
    const rig = this.bodyRig();
    ctx.save();
    this.traceBodyPath();
    ctx.clip();
    ctx.beginPath();
    pat.blaze(ctx, rig, this.blazeHead());
    ctx.rect(-4000, -4000, 8000, 8000);
    ctx.clip("evenodd");
    paint(false);
    ctx.restore();

    ctx.save();
    this.traceBodyPath();
    ctx.clip();
    ctx.beginPath();
    pat.blaze(ctx, rig, this.blazeHead());
    ctx.clip();
    paint(true);
    ctx.restore();
  }

  /** The torso this frame, for markings that have to move with it. `hw` interpolates the slice
   *  table and then runs it through the same `contourMult` the silhouette uses, so a patch edge
   *  measured as a fraction of the body stays a fraction of the body however the knobs are set. */
  private bodyRig(): BodyRig {
    const sh = PET_PARAMS.shape;
    const bellySwell = 1 + this.sleepAmount * 0.085;
    return {
      at: (t) => this.spinePoint(t),
      hw: (t) => {
        let i = 0;
        while (i < BODY_SLICES.length - 2 && BODY_SLICES[i + 1].t < t) i++;
        const a = BODY_SLICES[i];
        const b = BODY_SLICES[i + 1];
        const k = Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t || 1)));
        return lerp(a.hw, b.hw, k) * contourMult(t, sh, bellySwell);
      }
    };
  }

  /** Fill a part, then ink its edge **inset** -- the line lives inside the silhouette, never outside
   *  it. Fill first, then stroke the same path at twice the width under a clip of that path, so only
   *  The inner half of the stroke survives.
   *
   *  The old order (stroke at 2×, then fill over it) put the ink *outside*: every part of the cat
   *  grew by `width`, and on a two-tone coat the white patches grew a black rim that sat outside the
   *  shape it was meant to bound -- a sticker edge. Inset keeps the geometry the silhouette was
   *  measured at: the white area loses `width` of itself to the line instead of the cat gaining it. */
  private fillInked(
    path: () => void,
    ink?: { color: string; width: number },
    strokePath: () => void = path
  ) {
    const ctx = this.ctx;
    path();
    ctx.fill();
    const o = ink ?? this.skin.outline;
    if (!o) return;
    ctx.save();
    path();
    ctx.clip();
    ctx.strokeStyle = o.color;
    ctx.lineWidth = o.width * 2;
    /* The clip is always the closed shape (so the ink stays inset), but the stroke need not be:
       a limb that grows out of the torso has no edge at its root, and stroking the closing segment
       rules a line across the shoulder. See `armEdge` in drawArms. */
    strokePath();
    ctx.stroke();
    ctx.restore();
  }

  /** Ink along an edge that is not followed by a fill (the silhouette after the body is already
   *  painted, where a widened stroke would eat into the patches). Inset for the same reason as
   *  `fillInked`: clipped to the shape, stroked at 2×, so the line lives inside the silhouette and
   *  The body is not a pixel fatter than the path the silhouette was measured at. */
  private strokeInked(path: () => void) {
    const o = this.skin.outline;
    if (!o) return;
    const ctx = this.ctx;
    ctx.save();
    path();
    ctx.clip();
    ctx.strokeStyle = o.color;
    ctx.lineWidth = o.width * 2;
    path();
    ctx.stroke();
    ctx.restore();
  }

  /** The second colour of the coat, as one flat fill. The clip is submitted while the transform is
   *  still the stage's, which is also the space the blaze is traced in (see `tuxBlaze`), so the mask
   *  and the marking cannot drift apart when the head rotates.
   *
   *  One fill, one edge. The blaze used to be two paths -- a head plate and a bib -- and every
   *  version of that pair needed the two edges to land on the same pixel somewhere: the head's
   *  closing line and the bib's top cut, both on the neck. Where they were one row apart a hairline
   *  of black showed; on the same row their antialiasing blended into a grey line across the chest.
   *  Merging them into one closed path deletes the question: there is no second edge. */
  /** 花纹拿到的头部姿态。`faceShiftX` 必须和 `drawFace` 里那次 translate 用同一个数 —— 花纹
   *  和眼睛、鼻子是同一张脸上的东西，脸滑了花纹不滑，就是"贴在后层"。 */
  private blazeHead(): BlazeHead {
    return {
      x: this.headX,
      y: this.headY,
      angle: this.headAngle,
      faceShiftX: this.faceTurnX * PARALLAX_FACE
    };
  }

  private paintCoat() {
    const pat = this.skin.pattern;
    if (!pat) return;
    const ctx = this.ctx;
    ctx.save();
    this.traceBodyPath();
    ctx.clip();
    ctx.fillStyle = pat.color;
    ctx.beginPath();
    pat.blaze(ctx, this.bodyRig(), this.blazeHead());
    ctx.fill();
    ctx.restore();
  }

  private drawTail(ctx: CanvasRenderingContext2D) {
    const { start, c1, c2, end } = this.tailCurve();
    const pat = this.skin.pattern;
    const o = this.skin.outline;
    const mix = (p: Point, q: Point, k: number): Point => ({
      x: lerp(p.x, q.x, k),
      y: lerp(p.y, q.y, k)
    });
    /* De Casteljau, not a sampled polyline: a two-colour tube has to switch colour at one exact
     * point of one exact curve, and 16 points of polyline put facets on the outside of the bend.
     * `t` is where the patch colour takes over, measured from the hip. */
    const t = pat && pat.tail > 0 ? 1 - pat.tail : 1;
    const a = mix(start, c1, t);
    const b = mix(c1, c2, t);
    const c = mix(c2, end, t);
    const d = mix(a, b, t);
    const e = mix(b, c, t);
    const f = mix(d, e, t);
    const W = 16;
    ctx.save();
    if (o) {
      ctx.strokeStyle = o.color;
      ctx.lineWidth = W + o.width * 2;
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, end.x, end.y);
      ctx.stroke();
    }
    ctx.lineWidth = W;
    ctx.strokeStyle = this.skin.furColor;
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.bezierCurveTo(a.x, a.y, d.x, d.y, f.x, f.y);
    ctx.stroke();
    if (pat && pat.tail > 0) {
      ctx.strokeStyle = pat.color;
      ctx.beginPath();
      ctx.moveTo(f.x, f.y);
      ctx.bezierCurveTo(e.x, e.y, c.x, c.y, end.x, end.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Head and torso are ONE path. The crown is a single quadratic whose endpoints are the first
     silhouette slice itself, so the dome is tangent to the head by construction; below it every
     measured point is a curve *control* and the outline passes through the midpoints between them,
     which is what lets the shoulders flow into the hips instead of ending in corners. */
  private traceBodyPath() {
    const ctx = this.ctx;
    const sh = PET_PARAMS.shape;
    const head = this.spinePoint(sh.headT);
    const cosA = Math.cos(this.headAngle);
    const sinA = Math.sin(this.headAngle);
    const left: Point[] = [];
    const right: Point[] = [];
    const bellySwell = 1 + this.sleepAmount * 0.085;

    for (const slice of BODY_SLICES) {
      const sp = this.spinePoint(slice.t);
      const hw = slice.hw * contourMult(slice.t, sh, bellySwell);
      if (slice.t <= sh.headT + 0.14) {
        const tiltW = slice.t <= sh.headT + 0.06 ? 1 : (sh.headT + 0.18 - slice.t) / 0.12;
        const ang = this.headAngle * tiltW;
        const c = Math.cos(ang);
        const s = Math.sin(ang);
        const relY = sp.y - head.y;
        left.push({ x: head.x + (sp.x - hw - head.x) * c - relY * s, y: head.y + (sp.x - hw - head.x) * s + relY * c });
        right.push({ x: head.x + (sp.x + hw - head.x) * c - relY * s, y: head.y + (sp.x + hw - head.x) * s + relY * c });
      } else {
        left.push({ x: sp.x - hw, y: sp.y });
        right.push({ x: sp.x + hw, y: sp.y });
      }
    }

    const base = this.spinePoint(1.0);
    /* The crown: the crown's shoulders sit on the forehead slice itself, pulled in by
       `inset` and up by `lift`, so the dome is anchored to the head's own width instead of floating
       above it at a fixed ±hwTop/2. The arc is then closed with an explicit lineTo down to the
       slice; here the shoulders stay ordinary chain points so that step is smoothed like everything
       else, because that step is exactly the hard joint on the crown-to-side transition. */
    const inset = 14 * (1 - sh.jawSquareness * 0.35);
    const lift = 6 * (1 - sh.jawSquareness * 0.3);
    const arch = -2 + sh.jawSquareness * 1.4;
    // catEngine.ts:10842 - a square jaw pushes the crown down as it widens the cheeks.
    const apexY = this.spinePoint(0.11).y - head.y - sh.crownLift - sh.jawSquareness * 1.5;
    const inHead = (lx: number, ly: number): Point => ({
      x: head.x + lx * cosA - ly * sinA,
      y: head.y + lx * sinA + ly * cosA
    });
    const on = (p: Point, lx: number, ly: number): Point => {
      const o = inHead(lx, ly);
      return { x: p.x + o.x - head.x, y: p.y + o.y - head.y };
    };

    const ring: Point[] = [
      on(left[0], inset, -lift),
      inHead(0, apexY + arch),
      on(right[0], -inset, -lift),
      ...right.slice(1),
      { x: base.x, y: base.y + 6 },
      ...left.slice(1).reverse()
    ];
    /* Past 0.35, past 0.35 the first side chords trade their midpoint curve for a
       straighter chord, and the endpoint is anchored to the crown end of the chord on BOTH sides:
       the right loop walks the slices downward and takes `i <= 2`, the left loop walks the same
       pairs upward and takes `i <= 3`. Two of those three chord pairs reproduce here. Chord k=0
       (shoulder -> first slice) carries the ring[0] seam, whose joint is pinned to that chord's
       midpoint on both ends, so giving it k would break the mirror -- the one-sided kink this
       slot used to draw. The left half is traversed bottom-up, so its crown-anchored k is 1-k. */
    const boxy = sh.jawSquareness > 0.35 ? 0.5 + sh.jawSquareness * 0.36 : 0.5;
    const boxyAt = (i: number): number => {
      const k = i <= 12 ? i - 2 : 23 - i;
      if (sh.jawSquareness <= 0.35 || k < 1 || k > 2) return 0.5;
      return i <= 12 ? boxy : 1 - boxy;
    };
    ctx.beginPath();
    const tail = ring[ring.length - 1];
    ctx.moveTo((tail.x + ring[0].x) / 2, (tail.y + ring[0].y) / 2);
    for (let i = 0; i < ring.length; i++) {
      const next = ring[(i + 1) % ring.length];
      const f = boxyAt(i);
      ctx.quadraticCurveTo(ring[i].x, ring[i].y, ring[i].x + (next.x - ring[i].x) * f, ring[i].y + (next.y - ring[i].y) * f);
    }
    ctx.closePath();
  }

  private emit(layer: Layer) {
    /* 每帧现取，不缓存：keyTimes 会被裁剪（frame 里滤掉 950 ms 以前的），缓存一份反而要同步。 */
    const keys = this.keyTimes;
    this.onLayer?.(layer, this.ctx, {
      now: this.now,
      lastKeyAt: keys.length ? keys[keys.length - 1] : -Infinity,
      /* 倾斜速度：挂件用它做惯性摆动（铃铛）。位置给不了这个信息，静止时铃铛必须垂着。 */
      sway: this.leanSpring.v
    });
  }

  private drawCat(ctx: CanvasRenderingContext2D) {
    const base = this.spinePoint(1.0);

    // Grounded hind paws: they only read as two bumps past the hips.
    const pat = this.skin.pattern;
    ctx.fillStyle = pat?.paw ? pat.color : this.skin.furColor;
    for (const [fx, fy] of [
      [base.x - 42, base.y - 3],
      [base.x + 34, base.y - 1]
    ]) {
      this.fillInked(() => {
        ctx.beginPath();
        ctx.ellipse(fx, fy, 15.5, 11.8, 0, 0, Math.PI * 2);
      });
    }

    this.emit("under-ears");

    ctx.fillStyle = this.skin.furColor;
    ctx.globalAlpha = this.bodyAlpha;
    this.traceBodyPath();
    ctx.fill();
    /* The coat's second colour, then the edge. Both ride inside `bodyAlpha`: a fading body that
     * left its patches at full strength would read as a stain floating over the desk. */
    this.paintCoat();
    this.strokeInked(() => this.traceBodyPath());
    ctx.globalAlpha = 1;

    /* The ears ride over the body fill, not under it. Under it the skull owned the silhouette and
     * swallowed both roots -- every ear read as a stub pasted on the crown, and on a two-tone coat
     * The crown's ink line cut a solid ear off the head cap it is supposed to merge with. Over it,
     * The fill simply covers the coat underneath, which is what an ear does.
     *
     * The ear edges keep their root hooks: both roots sit *inside* The skull, so a full stroke runs
     * each edge a short way past the crown / cheek contour before it stops. Those four short strokes
     * are the only thing that says "the ear is in front of the head" on a pale coat -- clip them away
     * and the ear grows straight out of the silhouette with no root at all. The base chord is still
     * never inked, so nothing rules a line across the forehead. */
    this.drawHeadEars(ctx);

    this.emit("over-ears");

    ctx.save();
    ctx.translate(this.headX, this.headY);
    ctx.rotate(this.headAngle);
    this.drawFace(ctx);
    ctx.restore();
    this.emit("over-face");
  }

  private drawHeadEars(ctx: CanvasRenderingContext2D) {
    // Ears sit on the skull, far behind the face plane: they trail the turn at its 0.18 rate
    // while the face group slides 0.72 -- the differential is the depth cue.
    const headSpace = () => {
      ctx.translate(this.headX, this.headY);
      ctx.rotate(this.headAngle);
      ctx.translate(this.faceTurnX * PARALLAX_EAR, 0);
    };

    /* Ink first, unclipped: the root hooks live *inside* The skull, so clipping to the outside of
       the body was exactly what deleted them. The stroke is drawn over the body's own crown line,
       which is what puts the ear in front of the head. The fill below then covers the inner half of
       the stroke, leaving the same 1.3 inset edge the rest of the silhouette uses. */
    if (this.skin.outline) {
      ctx.save();
      headSpace();
      this.drawEars(ctx, true);
      ctx.restore();
    }

    /* Then the fill, unclipped: covering the coat under the root is the point, and it is the only
       thing that lets a solid ear reach a solid head cap without a seam. */
    ctx.save();
    headSpace();
    this.drawEars(ctx, false);
    ctx.restore();
  }

  /** The seated cat has no arms at rest, just four clean lines: an outer
   *  leg curve and an inner gap line per side, faded in lemon grey. Each side fades
   *  with its own paw's idle weight, so a paw that goes off
   *  to a key uncovers the body fill without leaving its silhouette line behind. */
  /** The planted supporting arm: while the pointer paw sits on
   *  The plate, the other paw is drawn as a diagonal prop arm carrying its crease pair instead
   *  of the seated leg lines. */
  private plantedArm(paw: Paw): boolean {
    return (
      paw.side !== this.mousePaw &&
      paw.idleWeight > 0.05 &&
      this.paws[this.mousePaw].mode === "mouse"
    );
  }

  private drawIdleLegs(ctx: CanvasRenderingContext2D) {
    const top = this.spinePoint(0.66);
    const mid = this.spinePoint(0.84);
    const bot = this.spinePoint(1.0);
    // The outer line is the leg's edge against the body silhouette, so it stays at 's
    // 41/35; the inset closes the pair by sliding the inner gap line out toward it (normalised
    // so the shipped 0.86 leaves 6.5/9.5 untouched).
    const close = PET_PARAMS.shape.armLineInset / 0.86;
    const innerTop = 41 - 34.5 * close;
    const innerBot = 35 - 25.5 * close;
    const pat = this.skin.pattern;
    ctx.lineWidth = 1.4;
    for (const paw of [this.paws.L, this.paws.R]) {
      if (paw.idleWeight < 0.05 || this.plantedArm(paw)) continue;
      const sign = paw.side === "L" ? -1 : 1;
      const oTx = top.x + sign * 41;
      const oBx = bot.x + sign * 35;
      const oBy = bot.y - 1;
      const iTx = top.x + sign * innerTop;
      const iBx = bot.x + sign * innerBot;
      /* Both lines are drawn twice, once per tone: the crease has to stay legible where the leg
       * crosses a marking, and a mark can fall anywhere on the flank. */
      const lines = (onPatch: boolean) => {
        const grad = ctx.createLinearGradient(top.x, top.y, bot.x, bot.y);
        grad.addColorStop(0, this.crease(0, onPatch));
        grad.addColorStop(0.18, this.crease(0.64, onPatch));
        grad.addColorStop(0.92, this.crease(0.64, onPatch));
        grad.addColorStop(1, this.crease(0.25, onPatch));
        ctx.strokeStyle = grad;
        ctx.beginPath();
        ctx.moveTo(oTx, top.y);
        ctx.quadraticCurveTo(mid.x + sign * 41, mid.y, oBx, oBy);
        ctx.moveTo(iTx, top.y + 10);
        ctx.lineTo(iBx, oBy);
        ctx.stroke();
      };
      ctx.save();
      ctx.globalAlpha = paw.idleWeight;

      /* 静息的前腿不只是一对线，腿本身要有面，否则猫从胸口到桌面是一整团。
         填充是半透明白（不是新颜色）：黑毛被提亮一点、白斑几乎不动，四种花色都不用
         另配。透明度曲线照抄下面那条缝线的 0 → 0.18 起亮 → 0.92 → 尾端收，所以腿的
         上缘不会比线先出现，两者是同一条边界。 */
      const lift = PET_PARAMS.shape.idleLegFill;
      if (lift > 0) {
        const g = ctx.createLinearGradient(top.x, top.y, bot.x, bot.y);
        g.addColorStop(0, "rgba(255,255,255,0)");
        g.addColorStop(0.3, `rgba(255,255,255,${lift})`);
        g.addColorStop(0.92, `rgba(255,255,255,${lift})`);
        g.addColorStop(1, `rgba(255,255,255,${lift * 0.55})`);
        ctx.fillStyle = g;
        ctx.beginPath();
        // The path starts 40px above the leg: that end of the gradient is alpha 0, so the
        // fill's own top edge lands where it cannot be seen instead of ruling a line across
        // The chest.
        ctx.moveTo(oTx, top.y - 40);
        ctx.quadraticCurveTo(mid.x + sign * 41, mid.y, oBx, oBy + 10);
        ctx.lineTo(iBx, oBy + 10);
        ctx.lineTo(iTx, top.y + 10);
        ctx.closePath();
        ctx.fill();
      }

      this.paintOnCoat(lines);

      /* 前爪：两条线在 bot.y-1 收尾，爪心落在它们中间，下缘探出身体轮廓——和后爪一样，
         靠"轮廓上多出一个包"来读，不靠颜色（黑毛上任何填充都是黑的）。爪心间距要留够，
         两只爪的内缘一旦相碰就糊成一团。 */
      const pcx = bot.x + sign * 24;
      const pcy = bot.y + 1.5;
      const prx = 13.5;
      const pry = 10.2;
      const glove = !!pat?.paw;
      ctx.fillStyle = glove ? pat!.color : this.skin.furColor;
      const pawPath = () => {
        ctx.beginPath();
        ctx.ellipse(pcx, pcy, prx, pry, 0, 0, Math.PI * 2);
      };
      this.fillInked(pawPath, this.skin.limbInk);
      /* 爪背比腿再亮一档：腿是侧面受光，爪是朝上的一块，同一盏灯下它该更亮。 */
      if (lift > 0) {
        ctx.save();
        pawPath();
        ctx.clip();
        ctx.fillStyle = `rgba(255,255,255,${lift * 1.3})`;
        ctx.fillRect(pcx - prx, pcy - pry, prx * 2, pry * 2);
        ctx.restore();
      }
      // Toe clefts sit on the paw's lower rim, i.e. the edge that faces the desk.
      ctx.strokeStyle = this.crease(glove ? 1 : 0.5, glove);
      ctx.lineCap = "round";
      for (const toe of [-0.34, 0.34]) {
        const a = Math.PI / 2 + toe;
        ctx.beginPath();
        ctx.moveTo(pcx + Math.cos(a) * prx * 0.5, pcy + Math.sin(a) * pry * 0.5);
        ctx.lineTo(pcx + Math.cos(a) * prx * 0.95, pcy + Math.sin(a) * pry * 0.95);
        ctx.stroke();
      }
      ctx.lineCap = "butt";
      ctx.restore();
    }
  }

  /** The ear is a rigid triangle hung on a mount inside the skull, which is how it is drawn:
   *  The whole organ turns about its mount, so folding carries the outer root in and down with the
   *  apex out. Nothing here can bulge, fold back or dent: `height` is the triangle's height, its
   *  base chord runs root-to-root *inside* The skull, and `round` is how far each edge stops short
   *  of the apex.
   *  The numbers are not the global ones: they are the base blended with every pose's ear delta at
   *  The mood the cat is actually in, so an airplane ear can be a different shape and not merely a
   *  different angle.
  *  Called twice: once for the outline (unclipped, over the body's crown line) and once for the
  *  fill (also over the coat). Both roots sit inside the skull, so the visible part of each stroke
  *  inside the contour is a short root hook -- the ear-in-front cue. The base chord is never inked:
  *  it spans those roots, and drawn over the coat it rules a line straight across the crown. */
  private drawEars(ctx: CanvasRenderingContext2D, inkOnly: boolean) {
    const o = this.skin.outline;
    if (inkOnly && !o) return;
    const p = this.currentEar();
    const perk = this.earPerk.x;
    const flatten = Math.max(0, -perk);
    const drop = flatten * p.drop;
    const half = p.width / 2;
    const len = p.height * (1 - flatten * p.foldShort);
    for (const side of [-1, 1] as const) {
      const flick = side === -1 ? this.earFlick.L : this.earFlick.R;
      const lean = p.lean - perk * p.perkLean + Math.sin(flick * Math.PI) * PET_PARAMS.motion.flickLean;
      const cos = Math.cos(lean);
      const sin = Math.sin(lean);
      const mountX = side * (p.rootCx + flatten * p.spread);
      // Local ear space: +x is outward, the origin is the mount at the top of the skull.
      // measures 11 down and 6 out per unit of negative perk, then rotates the ear by the perk.
      const place = (px: number, py: number): Point => ({
        x: mountX + side * (px * cos - py * sin),
        y: p.pivotY + drop + px * sin + py * cos
      });
      const out = place(half, p.rootOutY - p.pivotY);
      // The inner root sits higher and closer to the hinge than the outer one: a root
      // symmetric about the crown centre carves a deep V into the top of the head.
      const inn = place(-half * p.rootInRatio, p.rootInY - p.pivotY);
      const tip = place(0, -len);
      const oLen = Math.hypot(out.x - tip.x, out.y - tip.y) || 1;
      const iLen = Math.hypot(inn.x - tip.x, inn.y - tip.y) || 1;
      const r = Math.max(0, Math.min(p.round, Math.min(oLen, iLen) * 0.5));
      /* The ear arc is two cubics over the full root-to-apex edges, mirrored by sideSign -- one
         arc per side, and `round` is not one of its knobs. Here the arc is cut back by `round` and
         the tip closed by a quadratic tangent to the two cut ends, so the apex inherits the arc's own
         slope. Landing a control back on the chord instead flattens the run-in and the rounding then
         bulges again, which is the second curve. bowUpper/bowLower = 1 give its measured bulge -- 16.4%
         of the edge length off the outer edge, 11.6% off the inner -- and bowPos says where along the
         edge that bulge sits; 0 on both degenerates to the straight triangle with its tip at `r`. */
      const centroid = { x: (out.x + tip.x + inn.x) / 3, y: (out.y + tip.y + inn.y) / 3 };
      const oa = earArc(out, tip, p.bowPos, 0.164, p.bowUpper, centroid);
      const ia = earArc(inn, tip, p.bowPos, 0.116, p.bowLower, centroid);
      const oc = cutCubic(out, oa.c1, oa.c2, tip, 1 - r / oLen);
      const ic = cutCubic(inn, ia.c1, ia.c2, tip, 1 - r / iLen);
      const cap = lineIsect(oc.end, oc.tan, ic.end, ic.tan);
      /* A two-tone coat can make one ear solid: on a cow cat that is how the head cap reaches the
       * ear without a seam, since both sides of the joint are the same flat black. */
      const pat = this.skin.pattern;
      ctx.fillStyle = (pat && (side === -1 ? pat.ear.L : pat.ear.R) ? pat.color : this.skin.furColor);
      const edges = (close: boolean) => {
        ctx.beginPath();
        ctx.moveTo(out.x, out.y);
        ctx.bezierCurveTo(oc.c1.x, oc.c1.y, oc.c2.x, oc.c2.y, oc.end.x, oc.end.y);
        ctx.quadraticCurveTo(cap.x, cap.y, ic.end.x, ic.end.y);
        ctx.bezierCurveTo(ic.c2.x, ic.c2.y, ic.c1.x, ic.c1.y, inn.x, inn.y);
        if (close) ctx.closePath();
      };
      if (inkOnly) {
        ctx.strokeStyle = o!.color;
        ctx.lineWidth = o!.width * 2;
        edges(false);
        ctx.stroke();
      } else {
        edges(true);
        ctx.fill();
        if (this.skin.earInner) {
          const e = this.skin.earInner;
          /* 粉区裁在耳朵自己的形状里：三角形再怎么鼓也不会越出轮廓，更不会盖住 1.3 内描边
             和那四条耳根勾线。`q(u,v)` 先在底弦上取 u（0 = 内根，1 = 外根），再从那点朝
             耳尖收 v（0 = 底弦，1 = 耳尖）：底边因此永远平行于底弦，两腰永远朝耳尖汇聚，
             是耳廓的内缩版而不是歪掉的三角。`base` 把底边抬到头顶横线之上，粉色才不会落
             进额头。 */
          ctx.save();
          edges(true);
          ctx.clip();
          const q = (u: number, v: number) => {
            const bx = inn.x + (out.x - inn.x) * u;
            const by = inn.y + (out.y - inn.y) * u;
            return { x: bx + (tip.x - bx) * v, y: by + (tip.y - by) * v };
          };
          const bl = q(e.inset, e.base);
          const br = q(1 - e.inset, e.base);
          const top = q(0.5, e.rise);
          /* 外凸拨片：三条边各在**屏幕空间**朝外法向鼓出，三个角再用 quadratic 圆过去。
             外法向取「边中点 - 三角重心」，控制点 = 边中点 + 外法向 * bulge * 边长；
             边走「切点 → 切点」，角走 `quadraticCurveTo(角点, 下一切点)`。
             不能只在 (u,v) 里把边画直：q 是双线性的，`cross*u*(1-v)` 随 v 收缩会让
             投到屏幕上的边自己往里凹，那正是用户不要的「内凹三角」。 */
          const cx = (bl.x + br.x + top.x) / 3;
          const cy = (bl.y + br.y + top.y) / 3;
          const bulgeCtrl = (a: Point, b: Point): Point => {
            const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
            const dx = mx - cx, dy = my - cy;
            const d = Math.hypot(dx, dy) || 1;
            const len = Math.hypot(b.x - a.x, b.y - a.y);
            return { x: mx + (dx / d) * e.bulge * len, y: my + (dy / d) * e.bulge * len };
          };
          const cAB = bulgeCtrl(bl, br), cBC = bulgeCtrl(br, top), cCA = bulgeCtrl(top, bl);
          const k = e.round;
          const near = (a: Point, b: Point): Point => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });
          const a0 = near(bl, br), a1 = near(br, bl), a2 = near(br, top);
          const b0 = near(top, br), b1 = near(top, bl), c0 = near(bl, top);
          ctx.fillStyle = e.fill;
          ctx.beginPath();
          ctx.moveTo(a0.x, a0.y);
          ctx.quadraticCurveTo(cAB.x, cAB.y, a1.x, a1.y);
          ctx.quadraticCurveTo(br.x, br.y, a2.x, a2.y);
          ctx.quadraticCurveTo(cBC.x, cBC.y, b0.x, b0.y);
          ctx.quadraticCurveTo(top.x, top.y, b1.x, b1.y);
          ctx.quadraticCurveTo(cCA.x, cCA.y, c0.x, c0.y);
          ctx.quadraticCurveTo(bl.x, bl.y, a0.x, a0.y);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
      }
    }
  }

  /** The whole face is two chartreuse eyes and three short whiskers per side.
   * The black cat has no nose and no mouth line while it rests. */
  private drawFace(ctx: CanvasRenderingContext2D) {
    const gazeX = this.eyeLookX;
    const gazeY = this.eyeLookY;
    const closedness = clamp(Math.max(this.sleepAmount, this.blinkPhase), 0, 1);
    const grumpy = clamp(this.annoyance, 0, 1);
    // The 2.5D face turn: the whole face group slides toward the gaze.
    ctx.save();
    ctx.translate(this.faceTurnX * PARALLAX_FACE, 0);

    for (const side of [-1, 1] as const) {
      const ex = side * 23;
      const ey = -1;
      ctx.save();
      ctx.translate(ex, ey);
      ctx.rotate(side * 0.025);

      if (closedness > 0.85) {
        ctx.strokeStyle = CLOSED_EYE_INK;
        ctx.lineWidth = 2.9;
        ctx.beginPath();
        ctx.moveTo(-13.5, -0.5);
        ctx.quadraticCurveTo(0, 5.2, 13.5, -0.5);
        ctx.stroke();
        ctx.restore();
        continue;
      }

      const rx = 14.8 * (1 + this.curiosity * 0.06);
      const ry = 13.4 * (1 + this.curiosity * 0.09);
      const openRy = Math.max(1.2, ry * (1 - closedness));

      ctx.save();
      if (grumpy > 0.04) {
        const inner = -openRy + openRy * 0.9 * grumpy;
        const outer = -openRy + openRy * 0.56 * grumpy;
        ctx.beginPath();
        ctx.moveTo(-rx - 4, side < 0 ? outer : inner);
        ctx.lineTo(rx + 4, side < 0 ? inner : outer);
        ctx.lineTo(rx + 4, openRy + 4);
        ctx.lineTo(-rx - 4, openRy + 4);
        ctx.closePath();
        ctx.clip();
      }

      /* Half-closed iris: ease from the skin's eye colour into the closed-eye ink so the thinning
       * sliver matches the arc that replaces it at 0.85, instead of flashing chartreuse. */
      ctx.fillStyle = inkMix(this.skin.eyeColor, CLOSED_EYE_INK, smoothstep(0.28, 0.75, closedness));
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, openRy, 0, 0, Math.PI * 2);
      ctx.fill();

      if (openRy > 3.2) {
        ctx.save();
        ctx.beginPath();
        ctx.ellipse(0, 0, rx, openRy, 0, 0, Math.PI * 2);
        ctx.clip();
        const prx = Math.min(rx - 2.4, (6.2 + this.curiosity * 4.2) * (1 - grumpy * 0.34));
        const pry = Math.min(openRy - 1.4, 8.8 + this.curiosity * 1.9);
        const travelX = Math.max(2.6, rx - prx - 1);
        const travelY = Math.max(2.2, openRy - pry - 0.6);
        const px = clamp(gazeX * travelX, -travelX, travelX) * (1 - this.sleepAmount);
        const py = clamp(gazeY * travelY, -travelY, travelY) * (1 - this.sleepAmount);
        ctx.fillStyle = this.skin.pupilColor;
        ctx.beginPath();
        ctx.ellipse(px, py, prx, pry, 0, 0, Math.PI * 2);
        ctx.fill();

        const sparkle = this.curiosity;
        if (sparkle > 0.25) {
          const ca = Math.min(0.92, sparkle * 0.95);
          ctx.fillStyle = `rgba(255,255,255,${ca.toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(px - 3.6 - sparkle * 0.8, py - 4 - sparkle * 0.5, 2.5 + sparkle * 0.7, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = `rgba(255,255,255,${(ca * 0.76).toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(px + 3.2, py + 3.2, 1.2 + sparkle * 0.4, 0, Math.PI * 2);
          ctx.fill();
        }
        // 屏幕光从下方打上来：眼睛下缘泛一层冷色，眼底再映出一块明显的屏幕亮斑
        //（横向扁圆高光，随上划闪一下；全部裁在眼裂内，不越出眼睛轮廓）。
        const screenLit = this.phoneLight();
        if (screenLit > 0.01) {
          ctx.save();
          ctx.globalCompositeOperation = "lighter";
          // 用 lighter 加色，多层叠加时中心亮度会累加，系数过高会把瞳孔和眼神轮廓冲成白片。
          // 因此各层 alpha 都压低：整眼泛光极淡，亮斑仍能看出是块小屏幕，但透得出底下的瞳孔。
          const g = ctx.createRadialGradient(0, openRy * 1.05, 0.5, 0, openRy * 0.82, rx * 1.08);
          g.addColorStop(0, `rgba(140, 194, 255, ${(0.12 * screenLit).toFixed(3)})`);
          g.addColorStop(0.45, `rgba(108, 165, 255, ${(0.05 * screenLit).toFixed(3)})`);
          g.addColorStop(1, "rgba(90, 145, 255, 0)");
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.ellipse(0, 0, rx, openRy, 0, 0, Math.PI * 2);
          ctx.fill();
          // 屏幕亮斑：落在眼底偏下，轻微跟着视线横移。外层柔光晕开，内层是一条更亮的
          // 扁核，像小屏幕倒映在眼睛下半部；上划时随 phoneLight 一起变亮。
          const spotX = px * 0.4;
          const spotY = openRy * 0.56;
          const spotRx = rx * 0.46;
          const spotRy = Math.max(2.4, openRy * 0.21);
          const halo = ctx.createRadialGradient(spotX, spotY, 0.4, spotX, spotY, spotRx * 1.75);
          halo.addColorStop(0, `rgba(206, 232, 255, ${(0.3 * screenLit).toFixed(3)})`);
          halo.addColorStop(0.42, `rgba(142, 194, 255, ${(0.13 * screenLit).toFixed(3)})`);
          halo.addColorStop(1, "rgba(104, 164, 255, 0)");
          ctx.fillStyle = halo;
          ctx.beginPath();
          ctx.ellipse(spotX, spotY, spotRx * 1.75, spotRy * 2.15, -0.08, 0, Math.PI * 2);
          ctx.fill();
          const core = ctx.createLinearGradient(spotX - spotRx, spotY, spotX + spotRx, spotY);
          core.addColorStop(0, "rgba(226, 240, 255, 0)");
          core.addColorStop(0.32, `rgba(238, 247, 255, ${(0.42 * screenLit).toFixed(3)})`);
          core.addColorStop(0.68, `rgba(212, 234, 255, ${(0.32 * screenLit).toFixed(3)})`);
          core.addColorStop(1, "rgba(190, 222, 255, 0)");
          ctx.fillStyle = core;
          ctx.beginPath();
          ctx.ellipse(spotX, spotY, spotRx, spotRy, -0.08, 0, Math.PI * 2);
          ctx.fill();
          // 下缘仍留一道细冷弧，把亮斑和眼眶下沿接起来。
          ctx.beginPath();
          ctx.ellipse(0, 0, Math.max(1, rx - 1.4), Math.max(1, openRy - 1.4), 0, Math.PI * 0.2, Math.PI * 0.8);
          ctx.strokeStyle = `rgba(178, 214, 255, ${(0.22 * screenLit).toFixed(3)})`;
          ctx.lineWidth = 1.3;
          ctx.stroke();
          ctx.restore();
        }
        ctx.restore();
      }
      ctx.restore();
      ctx.restore();
    }

    /* Nose and mouth, between the eyes and the whiskers, inside the face group -- so they inherit
     * The same 2.5D slide the eyes get and cannot drift off the muzzle when the cat turns. */
    this.drawMuzzle(ctx);

    ctx.strokeStyle = this.skin.whiskerColor;
    ctx.lineWidth = 1.05;
    for (const side of [-1, 1] as const) {
      // The 2.5D foreshortening: the whiskers on the far side of the
      // turn shorten while the near side lengthens, floored at 8.
      const len = Math.max(8, 12 + side * this.faceTurnX * 0.55);
      for (let i = 0; i < 3; i++) {
        const wy = 16 + i * 5;
        ctx.beginPath();
        ctx.moveTo(side * 34, wy);
        ctx.lineTo(side * (34 + len), wy + 2 + i * 1.1);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /** Nose and mouth -- cow only. `black` and `star` carry no `nose`, so this returns immediately and
   *  their whole face is eyes and whiskers; a plate and a mouth line can only be a value step off
   *  #141314, and every step that read at all read as a silver medallion on the muzzle.
   *
   *  A rounded inverted triangle on the eye line's lower edge, then the omega mouth -- no philtrum,
   *  so the mouth is not attached to the nose.
   *  Everything hangs off y=16.2, below the iris, and is quoted in the same head-local px as the
   *  eye (rx 14.8): a muzzle measured in absolute numbers would survive a head rescale as a
   *  misplaced feature, while this one moves with the eye line it belongs to.
   *  The corner lift relaxes when the cat is annoyed -- the arcs run flatter and the mouth reads as
   *  a frown without a second shape being drawn. */
  private drawMuzzle(ctx: CanvasRenderingContext2D) {
    const nose = this.skin.nose;
    if (!nose) return;
    const ink = nose.ink;
    /* 16.2 是从 17.4 上抬的：鼻板与嘴整组抬高 1.2，实测虹膜下缘到鼻板上缘还剩约 1 个单位
       的缝（6 倍放大下约 6px）。再往上就会贴上眼睛 —— 这是「略高于眼线」能走到的上限。 */
    const y = 16.2;
    const plate = () => {
      ctx.beginPath();
      /* A triangle with the top edge arched *upward*, not dipped: a dip between two raised wings
         is a heart, and a heart on a cat's muzzle reads as a cow's nose.
         Kept small -- 9.4 wide against the 14.8 iris radius. At 12 wide it was three quarters of an
         eye, and at this scale the muzzle stopped being a feature on a face and started being a
         face of its own. */
      ctx.moveTo(-4.7, y - 1.6);
      ctx.quadraticCurveTo(-5.0, y - 4.1, 0, y - 3.8);
      ctx.quadraticCurveTo(5.0, y - 4.1, 4.7, y - 1.6);
      ctx.quadraticCurveTo(4.4, y + 2.3, 0, y + 4.2);
      ctx.quadraticCurveTo(-4.4, y + 2.3, -4.7, y - 1.6);
      ctx.closePath();
    };
    /* Fill only, no ink ring: at 9.4 wide the plate is smaller than the stroke that used to go
       round it, and a 1.9 outline on a 9 px shape eats the shape. The mouth keeps its ink -- the
       philtrum and the omega are line work, the nose is a patch of colour. */
    ctx.fillStyle = nose.fill;
    plate();
    ctx.fill();

    /* No philtrum: the mouth is not attached to the nose. What is left is the omega on its own --
       two arcs that meet at a peak in the middle, dip, and lift again at the corners. Drawing them
       as a single downward run from a centre point (which is what the philtrum made them) reads as
       a frown, and a cat at rest is not frowning. The gap to the nose plate is 2.4 head-px, wide
       enough that the two never read as one stroke at any zoom. */
    const frown = clamp(this.annoyance, 0, 1);
    const lip = y + 7.0;
    /* Shallow on purpose: a 1.6 px dip against a 14 px mouth. Anything deeper reads as a pout, and
       this cat's resting face is placid -- the mouth is a soft line, not an expression. The corners
       sit slightly *above* The dip, which is the whole difference between an omega and a frown. */
    const dip = lip + 2.6;
    const corner = lip + 1.2 + frown * 1.4;
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, lip);
    ctx.quadraticCurveTo(-3.6, dip, -7.0, corner);
    ctx.moveTo(0, lip);
    ctx.quadraticCurveTo(3.6, dip, 7.0, corner);
    ctx.stroke();
  }

  /** Plush arm: a filled taper from a 13.2px shoulder to a 9.6px wrist, bowed outward so it never
   *  reads as a broomstick, ending in a mitten paw. (Was 15 / 10.6 -- 15% thicker than the plush
   *  reads at this size, and the sleeve swallowed the paw.) */
  private drawPhone(ctx: CanvasRenderingContext2D) {
    if (this.phoneAmount <= 0.001) return;
    paintPhone(ctx, { presence: this.phonePresence() });
  }

  /** 屏幕朝向猫自己：冷色屏幕光反射在猫脸和胸口上。用 lighter 叠在毛色上，
   *  只照亮猫的轮廓内部，不会在透明背景上留下蓝色光斑。 */
  private drawPhoneGlow(ctx: CanvasRenderingContext2D) {
    const a = this.phoneLight();
    if (a <= 0.001) return;
    ctx.save();
    this.traceBodyPath();
    ctx.clip();
    ctx.globalCompositeOperation = "lighter";
    ctx.translate(196, 166);
    ctx.scale(1.18, 0.9);
    const g = ctx.createRadialGradient(0, 0, 4, 0, 0, 64);
    g.addColorStop(0, `rgba(120, 176, 255, ${0.36 * a})`);
    g.addColorStop(0.45, `rgba(96, 152, 255, ${0.18 * a})`);
    g.addColorStop(1, "rgba(90, 145, 255, 0)");
    ctx.fillStyle = g;
    ctx.fillRect(-90, -90, 180, 180);
    ctx.restore();
  }

  private drawArms(ctx: CanvasRenderingContext2D, only?: "L" | "R") {
    const pat = this.skin.pattern;
    const shoulderBase = this.spinePoint(0.65);
    const seat = this.spinePoint(1.0);
    for (const paw of [this.paws.L, this.paws.R]) {
      if (only && paw.side !== only) continue;
      // Fades the drawn limb out as the paw settles into rest (activeArmWeight =
      // 1 - idleWeight - curlWeight, alpha = min(1, w * 1.2), catEngine.ts:10580-10591);
      // at rest only the seated leg lines above remain -- except the supporting arm of the
      // paw that is not on the mouse, which fades *in* with the same weight.
      const planted = this.plantedArm(paw);
      const armAlpha = planted
        ? paw.idleWeight
        : Math.min(1, Math.max(0, 1 - paw.idleWeight) * 1.2);
      if (armAlpha <= 0) continue;
      ctx.save();
      ctx.globalAlpha = armAlpha;
      const sign = paw.side === "L" ? -1 : 1;
      const shift = planted ? PET_PARAMS.shape.plantedShift : 0;
      const sx = shoulderBase.x + sign * (43 - shift);
      /* The anchor is the centre of the shoulder cap, so lifting it moves the limb's root up the
         flank; the paw target is untouched, which is why the arm also gets longer (and its bow,
         which scales with `len`, opens a little). */
      const sy = shoulderBase.y - PET_PARAMS.shape.shoulderLift + (planted ? 4 : 0);
      /* 任何一颗鼠标键按下都让爪心往下压一点。用的是
         `anyClickPress = max(left, right, middle)`，
         我们原来只算了 `left`，所以右键按下去爪子一动不动 —— 用户 2026-12-14 报的就是这个。
         `scrollFlash` 是滚轮的那一下，和左右中键并进同一个 max。 */
      const anyPress = Math.max(
        this.mousePress.left,
        this.mousePress.right,
        this.mousePress.middle,
        this.scrollFlash,
      );
      const dip = paw.dip * 3 + (paw.mode === "mouse" ? anyPress * 2 : 0);
      const px = planted ? seat.x + sign * (30 - shift) : paw.x;
      const py = (planted ? seat.y - 2 : paw.y) + dip;

      const dx = px - sx;
      const dy = py - sy;
      const len = Math.max(1, Math.hypot(dx, dy));
      const ux = dx / len;
      const uy = dy / len;
      const nx = -uy;
      const ny = ux;
      const rShoulder = 13.2;
      const rWrist = 9.6;
      const wristDist = Math.max(6, len - 8);
      const wx = sx + ux * wristDist;
      const wy = sy + uy * wristDist;
      const bowAmp = Math.min(7.5, len * 0.052);
      const midX = (sx + wx) * 0.5 + sign * bowAmp * Math.abs(uy);
      const midY = (sy + wy) * 0.5 + bowAmp * 0.45 * Math.abs(ux);

      ctx.fillStyle = this.skin.furColor;
      const armPath = () => {
        ctx.beginPath();
        ctx.moveTo(sx + nx * rShoulder, sy + ny * rShoulder);
        ctx.quadraticCurveTo(midX + nx * rShoulder * 0.86, midY + ny * rShoulder * 0.86, wx + nx * rWrist, wy + ny * rWrist);
        ctx.lineTo(wx - nx * rWrist, wy - ny * rWrist);
        ctx.quadraticCurveTo(midX - nx * rShoulder * 0.86, midY - ny * rShoulder * 0.86, sx - nx * rShoulder, sy - ny * rShoulder);
        ctx.closePath();
      };
      /* 肩端是臂长进躯干的那一端，`closePath()` 连出的那条直线只是**填充用的封口**，不该
         被描出来：描了会在肩上横一道线，两条侧边 + 封口读成一个空心方框（浅色猫尤其明显，
         深毛上墨=毛色恰好看不见）。描边只走两条侧边和腕端，clip 仍用闭合 armPath，
         所以还是 1.3 内描边、不会胖出形状。 */
      const armEdge = () => {
        ctx.beginPath();
        ctx.moveTo(sx + nx * rShoulder, sy + ny * rShoulder);
        ctx.quadraticCurveTo(midX + nx * rShoulder * 0.86, midY + ny * rShoulder * 0.86, wx + nx * rWrist, wy + ny * rWrist);
        ctx.lineTo(wx - nx * rWrist, wy - ny * rWrist);
        ctx.quadraticCurveTo(midX - nx * rShoulder * 0.86, midY - ny * rShoulder * 0.86, sx - nx * rShoulder, sy - ny * rShoulder);
      };
      this.fillInked(armPath, this.skin.limbInk, armEdge);

      /* The limb's shape is the black cat's, unchanged: same taper, same wrist, same paw ellipse,
       * same ink. Only the fill moves -- a tuxedo's paw is the coat's second colour while the
       * sleeve stays black -- so nothing here is configured per coat beyond that one colour.
       *
       * ry follows the wrist rather than being picked: the ellipse has to pass exactly through both
       * corners of the wrist, i.e. its half-height at the arm's 8px stand-off must equal `rWrist`.
       * 11.4 * 0.841 = 9.6. That is what makes the two-tone cut land on the arm's own end line
       * instead of leaving the wrist corners poking out around a smaller white disc. Change
       * `rWrist` and this has to be recomputed with it. */
      const pawRx = 14.8;
      const pawRy = 11.4;
      const ang = Math.atan2(dy, dx);
      const glove = !!pat?.paw;
      ctx.fillStyle = glove ? pat!.color : this.skin.furColor;
      this.fillInked(() => {
        ctx.beginPath();
        ctx.ellipse(px, py, pawRx, pawRy, 0, 0, Math.PI * 2);
      }, this.skin.limbInk);

      /* Toe clefts: two short splits just inside the front rim, not two long lines from the middle
       * out. The long pair reads as a chevron stamped on the paw however thin it is -- a cleft has
       * to be a notch in the edge, so it stays in the outer third and nearly parallel to its twin. */
      ctx.strokeStyle = this.crease(glove ? 1 : 0.5, glove);
      ctx.lineWidth = 1.4;
      ctx.lineCap = "round";
      for (const toe of [-0.38, 0.38]) {
        const a = ang + toe;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        ctx.beginPath();
        ctx.moveTo(px + ca * pawRx * 0.6, py + sa * pawRy * 0.6);
        ctx.lineTo(px + ca * pawRx * 0.97, py + sa * pawRy * 0.97);
        ctx.stroke();
      }
      ctx.lineCap = "butt";

      // The limb separation lines, drawn on every mode except
      // The mouse reach: that arm stays pure velvet black in open air, while an arm crossing the
      // black torso needs the pair to read at all ().
      if (paw.mode !== "mouse" && len > 28) {
        const inset = PET_PARAMS.shape.armLineInset;
        // A planted arm spans more of the body than a typing one, so its pair gets its own width
        // and its own span about the mid-point of the limb; at 1/1 this is the 0.18..0.72.
        const pairW = planted ? PET_PARAMS.shape.plantedLineWidth : 1;
        const pairS = planted ? PET_PARAMS.shape.plantedLineSpan : 1;
        const startT = 0.45 - 0.27 * pairS;
        const endT = 0.45 + 0.27 * pairS;
        ctx.lineWidth = 1.3;
        for (const sgn of [-1, 1]) {
          const csx = sx + ux * (len * startT) + nx * sgn * (rShoulder * inset * pairW);
          const csy = sy + uy * (len * startT) + ny * sgn * (rShoulder * inset * pairW);
          const cex = sx + ux * (len * endT) + nx * sgn * (rWrist * inset * (1.02 / 0.86) * pairW);
          const cey = sy + uy * (len * endT) + ny * sgn * (rWrist * inset * (1.02 / 0.86) * pairW);
          const grad = ctx.createLinearGradient(csx, csy, cex, cey);
          grad.addColorStop(0, this.crease(0));
          grad.addColorStop(0.22, this.crease(0.65));
          grad.addColorStop(0.84, this.crease(0.56));
          grad.addColorStop(1, this.crease(0));
          ctx.strokeStyle = grad;
          ctx.beginPath();
          ctx.moveTo(csx, csy);
          ctx.lineTo(cex, cey);
          ctx.stroke();
        }
      }

      // 右爪绕到屏幕那侧后大半被机身挡住，露出的外沿补一层屏幕冷光，
      // 深色毛上也能看清这只爪贴着机身右缘滑动。
      if (paw.mode === "phone" && paw.side === "R") {
        const lit = this.phoneLight();
        if (lit > 0.01) {
          ctx.save();
          ctx.beginPath();
          ctx.ellipse(px, py, pawRx, pawRy, ang, 0, Math.PI * 2);
          ctx.clip();
          ctx.globalCompositeOperation = "lighter";
          const rim = ctx.createLinearGradient(px - pawRx, py, px + pawRx, py);
          rim.addColorStop(0, `rgba(130, 184, 255, ${(0.5 * lit).toFixed(3)})`);
          rim.addColorStop(0.55, `rgba(104, 160, 255, ${(0.2 * lit).toFixed(3)})`);
          rim.addColorStop(1, "rgba(90, 145, 255, 0)");
          ctx.fillStyle = rim;
          ctx.fillRect(px - pawRx - 2, py - pawRy - 4, pawRx * 2 + 4, pawRy * 2 + 8);
          ctx.restore();
        }
      }
      ctx.restore();
    }
  }

  /* 睡眠时从头顶飘上去的三个 "z"。四个数各管一件事，调之前先看注释：
     `period` 一个 z 从生到灭的秒数（越大飘得越慢）；
     `rise/drift` 纵向/横向的总行程（越大飘得越远，字与字的间隔也跟着拉开）；
     `sizeFrom → sizeTo` 字号（飘的过程中长大，读起来才有"从嘴里出来"的透视）。 */
  private drawZzz(ctx: CanvasRenderingContext2D) {
    const period = 4.6;
    const rise = 58;
    const drift = 28;
    const sizeFrom = 13;
    const sizeTo = 27;
    const t = (this.now / 1000) % period;
    /* 白填充 + 中灰描边（用户 2026-12-15 选版）。描边统一走 CLOSED_EYE_INK，与闭眼眼线、
       白猫轮廓同族；原先走 `outline.color ?? furColor`，深色猫近黑的墨在深色壁纸上会消失，
       所以不再跟皮肤走。先描后填：灰描边居中压在字形两侧，白填充盖住内半、留下完整白芯，
       白底壁纸上白芯融进背景但灰轮廓仍勾得出 z 形。 */
    ctx.lineJoin = "round";
    ctx.strokeStyle = CLOSED_EYE_INK;
    ctx.fillStyle = "#ffffff";
    for (let i = 0; i < 3; i++) {
      const p = (t / period + i / 3) % 1;
      const size = sizeFrom + p * (sizeTo - sizeFrom);
      ctx.globalAlpha = (1 - p) * this.sleepAmount * 0.7;
      ctx.font = `${size}px system-ui, sans-serif`;
      /* 线宽随字号走：小字细、大字粗，固定线宽会把 13px 的 z 糊成一整块灰。 */
      ctx.lineWidth = size * 0.075;
      const x = this.headX + 40 + p * drift;
      const y = this.headY - 30 - p * rise;
      ctx.strokeText("z", x, y);
      ctx.fillText("z", x, y);
    }
  }
}
