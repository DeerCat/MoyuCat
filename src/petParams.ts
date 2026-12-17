/** Every number worth calibrating by eye, kept in one mutable object so the preview
 *  page can edit it live. The shipped pet starts from these values; once a calibration
 *  looks right it is copied back here. */
export interface EarParams {
  /** Apex distance from the ear root, in design pixels. */
  height: number;
  /** Distance between the two roots; the outer one carries the silhouette. */
  width: number;
  /** Outward angle of the resting ear, radians. */
  lean: number;
  pivotY: number;
  round: number;
  /** Curvature of the upper edge -- outer root up to the apex, the crown silhouette. 1 = the default ear, which peaks 16.4% of the edge length off the straight line, at 70% along it. */
  bowUpper: number;
  /** Curvature of the lower edge -- apex down to the inner root, facing the head. 1 = the same
   *  reference, whose peak is 11.6% of the edge length at 47% along. */
  bowLower: number;
  /** Where along the edge that bulge sits, 0 at the root and 1 at the apex. The reference puts it at
   *  0.59, which throws the curve against the tip; 0.22 keeps it in the root half. */
  bowPos: number;
  /** How much of the lean comes from perk. */
  perkLean: number;
  /** Negative perk morphs the pinna into the folded lobe: the shell shortens and the apex
   *  drops toward the crown rather than the ear becoming a different organ. */
  foldShort: number;
  /** Measures 11 down and 6 out per unit of negative perk. */
  drop: number;
  spread: number;
  rootCx: number;
  rootOutY: number;
  rootInY: number;
  rootInRatio: number;
}

/** Contour knobs, on the same spine spline we drive: each slice of the
 *  silhouette is multiplied by the band it falls in, so the head, the neck and the
 *  belly are three independent widths instead of one scale. */
export interface ShapeParams {
  /** Half-width multiplier for everything above the neck (t <= 0.33). Range 0.78-1.32. */
  headWidth: number;
  /** Squares the jaw: widens the lower head bands, drops the crown and, past 0.35, turns the
   * first cheek segments from midpoint curves into straight chords. Range 0-1. */
  jawSquareness: number;
  /** Half-width multiplier for the torso (t > 0.40). Range 0.80-1.25. */
  bodyChubbiness: number;
  /** Extra multiplier for the neck band alone (0.33 < t <= 0.40), on top of the blend of the
   *  head and torso measures. 1 reproduces the blend untouched. */
  neckWidth: number;
  /** How far the crown's control point sits above the spine at t=0.11, in design pixels. The dome
   *  is a midpoint chain, so the drawn crown follows this control at partial leverage -- at the
   *  shipped jaw (0.81) the topmost ring point sits just off the arch: 4 measures as 2.9 px,
   *  13.5 as 10.1 px. */
  crownLift: number;
  /** Where the head lives along the spine: the pivot for the head turn, the ears and the face. */
  headT: number;
  /** How far the arm's pair of separation lines sits inside the silhouette, as a fraction of the
   * shoulder radius (the reference uses 0.86 at the shoulder and 1.02 at the wrist, so the wrist end
   *  keeps that ratio; 0.86 reproduces the reference). Lower reads as a slimmer limb. */
  armLineInset: number;
  /** The planted supporting arm is longer than a typing arm, so its line pair gets its own
   * width multiplier and its own span about the mid-point of the arm (the plain arm pair
   *  runs 0.18..0.72 at the `armLineInset` offset). 1 reproduces that pair. */
  plantedLineWidth: number;
  plantedLineSpan: number;
  /** How far the whole planted arm -- shoulder, paw, silhouette and line pair -- is pulled back
   * toward the body's midline, in design pixels. 0 leaves it at 43 at the shoulder
   *  and 30 at the paw; positive reads as the arm bracing closer to the chest. */
  plantedShift: number;
  /** How far the shoulder anchor is lifted off the spine, in design pixels. The anchor is the
   *  *centre* of the shoulder cap, so the limb's root sits `rShoulder` above this point; positive
   *  values attach the arm higher up the flank and lengthen it (the paw target does not move).
   * 0 = spinePoint(0.65). */
  shoulderLift: number;
  /** Alpha of the translucent white wash that fills the seated front leg between its two crease
   * lines. 0 leaves the bare 4-line rest pose; a little lifts the leg off the torso on dark
   *  fur and does almost nothing on a white patch, so all three coats share one value. */
  idleLegFill: number;
}

export interface MotionParams {
  perkStiffness: number;
  perkDamping: number;
  /** Perk target = energy*E*(1-A) + curiosity*C - annoyance*A - sleep*S. */
  energy: number;
  curiosity: number;
  annoyance: number;
  sleep: number;
  flickDecay: number;
  /** Extra outward angle a live ear flick adds to the lean, on top of the resting shape. */
  flickLean: number;
  tiltStiffness: number;
  tiltDamping: number;
  tiltGain: number;
  fidget: number;
  leanCursor: number;
  leanMouse: number;
  /** How much of the cursor lean survives while mousing: the reach has to win, or the
   *  body leans away from the plate whenever the pointer sits on the other side. */
  leanMouseCursorDamp: number;
  /** Design units the upper body sinks per unit of |spineLean|. Leaning sideways without
   *  dropping reads as a tilt, not as reaching; this ties the drop to the lean so the two
   *  always arrive together. Applied through the spine's shear, so the hips stay on the desk. */
  leanCrouch: number;
  /** Design units the upper body sinks per unit of typing energy. The keyboard needs its own
   *  driver: with the cursor centred, lean can be ~0 while the cat is typing hard. */
  typeCrouch: number;
  /** Window-relative gains, a whole step above the screen ones
   *  because a cursor inside the pet window crosses the whole eye range in a short distance. */
  gazeLocalGainX: number;
  gazeLocalGainY: number;
  /** Band of window-normalised distance from the eye where direct eye contact fades in over the
   *  screen-centred basis (catEngine.ts:5057). */
  gazeHaloNear: number;
  gazeHaloFar: number;
  /** Rest gaze, applied only when there is no input: seconds after the last input before the
   *  stare starts to loosen, then seconds to fully recentre. Both are short so recentring moves at
   *  the same pace as the glance and the typing look-down. The follow smoothing uses `gazeGlanceRate`
   *  too, so one knob sets the speed of every eye motion. Interaction keeps gx/gy untouched. */
  gazeRestDelay: number;
  gazeRestRamp: number;
  /** Idle random-action scheduler (currently only the glance). All times in seconds: how long a
   *  glance holds, the minimum gap before the next one and the extra random gap on top; `rate` is
   *  the shared eye travel speed — used by the glance, the rest recentring and the typing lift —
   *  moving to/from the target. Suppressed while asleep so it never fights the iris recentring in
   *  drawFace. */
  gazeGlanceHold: number;
  gazeGlanceEveryMin: number;
  gazeGlanceEverySpan: number;
  gazeGlanceRate: number;
  /** Idle head tilt, picked at random alongside the glance: chance of a tilt instead of a glance
   *  at each scheduled slot, max angle in radians (random side), how long it holds and how fast
   *  the tilt eases in/out (shared follow rate for entering and releasing). */
  idleTiltChance: number;
  idleTiltAngle: number;
  idleTiltHold: number;
  idleTiltRate: number;
  /** 静息刷手机：进入静息后多久尝试取出（秒，min+随机 span）、触发概率、停留时长（秒，min+span）、
   *  上划轮询间隔（秒，min+span）、到点后真正上划的概率、一次上划时长（秒）和看手机时的小歪头
   *  角度（弧度）。`phoneEndChance` 是静息收尾（原本该睡着时）改选“一直刷手机直到输入唤醒”的
   *  概率，其余情况照常睡觉。 */
  phoneAfterRestMin: number;
  phoneAfterRestSpan: number;
  phoneChance: number;
  phoneHoldMin: number;
  phoneHoldSpan: number;
  phoneSwipeMin: number;
  phoneSwipeSpan: number;
  phoneSwipeChance: number;
  phoneSwipeTime: number;
  phoneEndChance: number;
  phoneTilt: number;
  /** Typing gaze: while a key is held (or just released) and the pointer is idle, the eyes snap
   *  down to the keyboard instead of first flicking back to the parked cursor. `gain` is the full
   *  look-down weight, applied instantly on keypress; `rate` eases only the lift after typing stops.
   *  Suppressed while the mouse is in use, so pointer interaction keeps its cursor-following gaze. */
  typeGazeGain: number;
  typeGazeRate: number;
  curiosityGain: number;
  curiosityDecay: number;
}

export interface PetParams {
  ear: EarParams;
  shape: ShapeParams;
  motion: MotionParams;
}

export const DEFAULT_EAR: EarParams = {
  height: 56,
  width: 61.5,
  lean: 0.345,
  pivotY: -5,
  round: 15.5,
  bowUpper: 1,
  bowLower: 1,
  bowPos: 0.22,
  perkLean: 0,
  foldShort: 0,
  drop: 8.5,
  spread: 10,
  rootCx: 29,
  rootOutY: 4,
  rootInY: -22,
  rootInRatio: 0.55
};

export const DEFAULT_SHAPE: ShapeParams = {
  headWidth: 0.89,
  jawSquareness: 0.81,
  bodyChubbiness: 1.03,
  neckWidth: 0.96,
  crownLift: 0,
  headT: 0.245,
  armLineInset: 0.62,
  plantedLineWidth: 1.17,
  plantedLineSpan: 1.43,
  plantedShift: 13.5,
  shoulderLift: 8,
  idleLegFill: 0.07
};

export const DEFAULT_MOTION: MotionParams = {
  perkStiffness: 1067,
  perkDamping: 23.5,
  energy: 0.12,
  curiosity: 0.16,
  annoyance: 0.58,
  sleep: 0.12,
  flickDecay: 8,
  flickLean: 0.12,
  tiltStiffness: 90,
  tiltDamping: 13,
  tiltGain: 0.012,
  fidget: 8,
  leanCursor: 0.3,
  leanMouse: 0.75,
  leanMouseCursorDamp: 0.4,
  leanCrouch: 12,
  typeCrouch: 8,
  gazeLocalGainX: 2.15,
  gazeLocalGainY: 2.05,
  gazeHaloNear: 0.38,
  gazeHaloFar: 0.82,
  gazeRestDelay: 1,
  gazeRestRamp: 0.2,
  gazeGlanceHold: 1.8,
  gazeGlanceEveryMin: 4,
  gazeGlanceEverySpan: 4,
  gazeGlanceRate: 14,
  idleTiltChance: 0.4,
  idleTiltAngle: 0.09,
  idleTiltHold: 1.6,
  idleTiltRate: 6,
  phoneAfterRestMin: 5,
  phoneAfterRestSpan: 4,
  phoneChance: 0.6,
  phoneHoldMin: 7,
  phoneHoldSpan: 5,
  phoneSwipeMin: 3.2,
  phoneSwipeSpan: 2.8,
  phoneSwipeChance: 0.55,
  phoneSwipeTime: 1,
  phoneEndChance: 0.5,
  phoneTilt: 0.045,
  typeGazeGain: 0.99,
  typeGazeRate: 15.5,
  curiosityGain: 0.4,
  curiosityDecay: 1.1
};

export const PET_PARAMS: PetParams = {
  ear: { ...DEFAULT_EAR },
  shape: { ...DEFAULT_SHAPE },
  motion: { ...DEFAULT_MOTION }
};

/** Overwrites only the keys present in `patch`; unknown keys are ignored so a stale
 *  calibration from an older build cannot poison the object. */
export function applyParams(patch: unknown) {
  if (!patch || typeof patch !== "object") return PET_PARAMS;
  const p = patch as Partial<PetParams>;
  for (const group of ["ear", "shape", "motion"] as const) {
    const src = p[group];
    if (!src || typeof src !== "object") continue;
    for (const [key, value] of Object.entries(src)) {
      if (key in PET_PARAMS[group] && typeof value === "number" && Number.isFinite(value)) {
        (PET_PARAMS[group] as unknown as Record<string, number>)[key] = value;
      }
    }
  }
  return PET_PARAMS;
}

export function resetParams() {
  Object.assign(PET_PARAMS.ear, DEFAULT_EAR);
  Object.assign(PET_PARAMS.shape, DEFAULT_SHAPE);
  Object.assign(PET_PARAMS.motion, DEFAULT_MOTION);
  return PET_PARAMS;
}

/** The four continuous drivers the engine already keeps. A named action is just a point
 *  in this space, so the shipped pet needs no action id: whatever the cat is feeling falls
 *  between these points by itself. */
export interface EarState {
  annoyance: number;
  energy: number;
  sleep: number;
  curiosity: number;
}

export interface PoseDef {
  name: string;
  state: EarState;
}

/** Changes the pinna itself per mood, not only its angle: an airplane ear is
 *  shorter, narrower at the apex and sits lower on the skull than an alert one. Each of
 *  these poses therefore owns a delta on the ear shape. */
export const POSES: PoseDef[] = [
  { name: "专注", state: { annoyance: 0, energy: 0.7, sleep: 0, curiosity: 0 } },
  { name: "警觉竖耳", state: { annoyance: 0, energy: 0.2, sleep: 0, curiosity: 0.5 } },
  { name: "放松", state: { annoyance: 0, energy: 0, sleep: 0.2, curiosity: 0.1 } },
  { name: "微愠", state: { annoyance: 0.4, energy: 0.6, sleep: 0, curiosity: 0 } },
  { name: "飞机耳", state: { annoyance: 1, energy: 0.9, sleep: 0, curiosity: 0 } },
  { name: "打瞌睡", state: { annoyance: 0, energy: 0, sleep: 1, curiosity: 0 } }
];

/** Changes the pinna itself per mood, not only its angle: an airplane ear is shorter,
 *  narrower at the apex and sits lower on the skull than an alert one, so each pose owns a delta
 *  on the ear shape. Calibrated by eye on the preview page, then copied back here. */
const DEFAULT_POSE_EAR: Record<string, Partial<EarParams>> = {
  专注: {
    height: -6.5,
    width: -21.5,
    lean: -0.055,
    pivotY: -3.5,
    round: -5,
    bowUpper: -0.26,
    bowLower: -0.35,
    bowPos: -0.04,
    drop: -0.5,
    rootCx: -6.5,
    rootOutY: -20.5,
    rootInY: -1,
    rootInRatio: -0.06
  },
  警觉竖耳: {
    height: -10.5,
    width: -23,
    lean: -0.07,
    pivotY: -1.5,
    foldShort: 0.11,
    round: -10,
    bowUpper: -0.49,
    bowLower: -0.44,
    bowPos: 0.19,
    drop: -4,
    rootOutY: -14,
    rootInY: -3.5,
    rootInRatio: 0.14
  },
  放松: {
    height: -9.5,
    width: -19,
    lean: 0.24,
    pivotY: -4.5,
    perkLean: 1.11,
    foldShort: 0.01,
    round: -9.5,
    bowUpper: -0.46,
    drop: -8.5,
    spread: -5,
    rootCx: -6,
    rootOutY: -23,
    rootInY: 0.5,
    rootInRatio: 0.22
  },
  微愠: {
    height: -5,
    width: -15.5,
    lean: -0.1,
    perkLean: 0.23,
    round: -5.5,
    bowUpper: -0.87,
    bowLower: -0.55,
    bowPos: -0.1,
    drop: -5.5,
    rootCx: -12,
    rootOutY: -25.5,
    rootInY: -4,
    rootInRatio: -0.21
  },
  飞机耳: {
    height: 2.5,
    width: -41.5,
    lean: 0.32,
    pivotY: -5.5,
    perkLean: 0.38,
    foldShort: 0.27,
    spread: -4,
    round: -12.5,
    /* The inner edge is taken flat (bowLower -1 -> resolved 0) while the upper edge keeps its
       resting bow (-0.01 -> resolved 0.99) -- a delta of -1 means "no bow", not "concave". */
    bowUpper: -0.01,
    bowLower: -1,
    bowPos: 0.05,
    drop: -8,
    rootCx: -19,
    rootOutY: -39.5,
    rootInY: -0.5,
    rootInRatio: 0.45
  },
  打瞌睡: {
    height: -5.5,
    width: -24.5,
    lean: -0.055,
    bowUpper: -0.18,
    bowLower: -0.6,
    rootCx: -9,
    rootOutY: -23,
    rootInY: -2
  }
};

/** Delta per pose, added to the base `PET_PARAMS.ear`. A live copy of the table above: the preview
 *  page edits it, and 恢复默认 puts the shipped calibration back rather than erasing it. */
export const POSE_EAR: Record<string, Partial<EarParams>> = Object.fromEntries(
  POSES.map((p) => [p.name, { ...DEFAULT_POSE_EAR[p.name] }])
);

const STATE_KEYS: (keyof EarState)[] = ["annoyance", "energy", "sleep", "curiosity"];

/** Normalised inverse-square weights over POSES, in declaration order. The epsilon caps how much
 *  a state owns its own shape: at 0.02 sitting on 飞机耳 gives it ~0.9 of the blend, so what the
 *  slider was set to is what gets drawn, while halfway between two poses they still trade off. */
export function poseWeights(state: EarState): number[] {
  const ws = POSES.map((p) => {
    let d2 = 0;
    for (const k of STATE_KEYS) {
      const dv = state[k] - p.state[k];
      d2 += dv * dv;
    }
    return 1 / (d2 + 0.02);
  });
  const total = ws.reduce((a, b) => a + b, 0);
  return ws.map((w) => w / total);
}

/** The ear the cat actually has right now: base plus the weighted blend of every pose delta. */
export function resolveEar(state: EarState): EarParams {
  const out = { ...PET_PARAMS.ear };
  const ws = poseWeights(state);
  POSES.forEach((p, i) => {
    const delta = POSE_EAR[p.name];
    if (!delta) return;
    for (const [key, value] of Object.entries(delta)) {
      if (typeof value !== "number") continue;
      const k = key as keyof EarParams;
      out[k] += value * ws[i];
    }
  });
  return out;
}

export function applyPoseOverrides(patch: unknown) {
  if (!patch || typeof patch !== "object") return POSE_EAR;
  for (const [name, delta] of Object.entries(patch as Record<string, unknown>)) {
    if (!POSE_EAR[name] || !delta || typeof delta !== "object") continue;
    for (const [key, value] of Object.entries(delta as Record<string, unknown>)) {
      if (key in DEFAULT_EAR && typeof value === "number" && Number.isFinite(value)) {
        POSE_EAR[name][key as keyof EarParams] = value;
      }
    }
  }
  return POSE_EAR;
}

export function resetPoseOverrides() {
  for (const p of POSES) POSE_EAR[p.name] = { ...DEFAULT_POSE_EAR[p.name] };
  return POSE_EAR;
}
