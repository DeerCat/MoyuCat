/** The shape of the decoration system. One decoration is one whole model: the adjustable faces are
 *  the four `Mount` numbers and the occlusion switch, every shape inside is authored as a constant in
 *  the decoration's own file. Nothing in this module draws anything -- it is the vocabulary the
 *  engine, the registry and the preview page all share. */

/** The finite set of frames the engine exposes, owned by `PetEngine.anchorFrame`. An anchor doubles
 *  as the exclusive slot: at most one decoration per anchor. */
export type AnchorName = "crown" | "face" | "ear.L" | "ear.R" | "neck" | "back" | "desk";

/** Where the decoration sits in the cat's own draw order. The five values map one-to-one onto the
 *  five boundaries of `PetEngine.onLayer`, which are the existing seams in drawKeyboard/drawCat:
 *
 *  keyboard → `behind-cat` → hind paws → `under-ears` → ears(the pass that sits under) → body fill
 *  → ears(the pass that sits over) → `over-ears` → face → `over-face` → legs/arms → `over-desk`
 *  → bubbles
 *
 *  Glasses must be `over-face`: mounted on `crown` they would slide off the eye line. */
export type Layer = "behind-cat" | "under-ears" | "over-ears" | "over-face" | "over-desk";

/** The only user-facing degrees of freedom a decoration has. `dx`/`dy` are frame-local (applied
 *  after the frame's own rotation, so a mount stays glued to the part it rides on); `tilt` stacks
 *  on top of the frame angle; `scale` is capped by the click-through silhouette, see `ink`. */
export interface Mount {
  dx: number;
  dy: number;
  scale: number;
  /** Radians. */
  tilt: number;
}

/** A live anchor, already resolved into design coordinates: the origin carries the frame's own
 *  offset and its own face-parallax term, so a mount never re-derives head rotation. */
export interface AnchorFrame {
  x: number;
  y: number;
  /** Radians. */
  angle: number;
}

/** Bounding box of the model's own ink, in decoration-local units with the mount origin at
 *  (0,0) and -y up, excluding the outline. P4 uses it to derive the `scale` ceiling. */
export interface Ink {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** 一帧里挂件能读到的状态。引擎每帧都给，装饰可以不接这个参数 —— 不接就是纯静态件。
 *  只放三个数：时钟、最近一次按键、倾斜速度。想要别的东西再加，别把引擎状态整包递进来。 */
export interface DecoState {
  /** 引擎时钟，毫秒。 */
  now: number;
  /** 最近一次按键的时间戳（同一个时钟）；一次都没按过是 -Infinity。 */
  lastKeyAt: number;
  /** 身体的横向倾斜速度（`leanSpring.v`，每秒多少 lean 单位，正 = 向右）。
   *
   *  给挂件做惯性用：铃铛挂在脖子上，身体一甩它会反向荡开。用**速度**而不是位移，是因为
   *  位移在倾斜静止时不为零，铃铛会一直歪着；只有动起来才该晃。 */
  sway: number;
}

export interface Decoration {
  id: string;
  /** Shown in the panel and the preview page. */
  label: string;
  anchor: AnchorName;
  /** Where the piece sits when the user leaves occlusion alone. The panel's off switch overrides this
   *  with `BEHIND_CAT`, so a head piece that pokes into the fur gets hidden by it instead. A piece
   *  already at `behind-cat` has no lower seam, so the panel hides the switch for it. */
  layer: Layer;
  ink: Ink;
  /** `scale` 滑杆的上下限，按件声明，不声明就用面板的保守默认（0.35–0.9）。
   *
   *  默认上限 0.9 不是为了好看，是为了穿透：头顶件的墨面一旦高过 `input.rs` 的 `CAT_E`
   *  上缘，那一块就不再属于窗口的可点区域，猫拖不动。`face` 件不受这条约束（它整个长在
   *  头里面），所以眼镜/墨镜可以放宽到 1.5 —— 详见 README「装饰」。 */
  scaleRange?: readonly [number, number];
  /** 帧旋转的折扣系数，默认 1（完全跟着锚点转）。
   *
   *  只有**横向很宽**的件才需要它。锚点帧的旋转来自脊柱切线，猫一歪身，一个 ±52 宽的长条
   *  两端会各翘起 `52·sin(θ)`，10° 就是 9 个单位，直接戳到脸上。真实的项圈是绕颈的闭合环，
   *  正面投影始终接近水平，不该跟着歪 —— 所以这一件把它压到 0.45。头顶件、眼镜都是小件，
   *  保持 1，跟着头转才对。 */
  frameTiltDamp?: number;
  /** Authored geometry only: it reads no parameters, the caller has already applied frame+Mount.
   *  `state` 是可选的：要动的件（比如铃铛）读它，静态件连参数都不用声明。 */
  draw(ctx: CanvasRenderingContext2D, state?: DecoState): void;
  /** The factory pose. The user can now override these through the panel, so this is the fallback a
   *  stored entry is merged onto, and what a reset returns to. */
  mount: Mount;
}

/** The one seam that sits before every fill of the cat's own body, which is where a piece goes when
 *  occlusion is switched off. */
export const BEHIND_CAT: Layer = "behind-cat";

/** Outline weight is shared by every decoration rather than tuned per piece, so hand-authored and
 *  procedural pieces sit in the same visual register. Matches the desk props' 1.6. */
export const OUTLINE = 1.6;
export const INK_OUTLINE = "#2b2d34";

/** Frame -> Mount, applied in that order: the frame lands the piece on the cat, the Mount nudges
 *  it in the frame's own axes.
 *
 *  `tilt` turns the piece about the middle of its own ink, not about the mount origin: pivoting on
 *  the perch point would swing the whole model sideways off the head. The pivot is scaled first
 *  because the rendered centre of a shrunken piece is `scale * centre`. */
export function applyMount(
  ctx: CanvasRenderingContext2D,
  f: AnchorFrame,
  m: Mount,
  ink: Ink,
  angleScale = 1
) {
  const px = ((ink.x0 + ink.x1) / 2) * m.scale;
  const py = ((ink.y0 + ink.y1) / 2) * m.scale;
  ctx.translate(f.x, f.y);
  ctx.rotate(f.angle * angleScale);
  ctx.translate(m.dx + px, m.dy + py);
  ctx.rotate(m.tilt);
  ctx.translate(-px, -py);
  ctx.scale(m.scale, m.scale);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
}
