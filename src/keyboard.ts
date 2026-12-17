export type KeyKind = "char" | "mod" | "fn" | "nav" | "space";

export interface KeySpec {
  id: string;
  label: string;
  /** Legend shown by the floating key bubble, which spells out what the cap abbreviates. */
  bubble: string;
  /** Paints the W and Enter caps in a warm accent so the board reads as a custom kit. */
  orange: boolean;
  /** Left edge in keyboard units, 1 unit = one 1U keycap. */
  u: number;
  w: number;
  row: number;
  kind: KeyKind;
  vks: number[];
}

export const BOARD_UNITS = 15;
export const BOARD_ROWS = 6;

type Cell = [label: string, w: number, vks: number[], kind?: KeyKind, bubble?: string];

/** Letters and digits have VK codes equal to their char codes. */
function chars(s: string, kind: KeyKind = "char"): Cell[] {
  return [...s].map((c) => [c, 1, [c.charCodeAt(0)], kind]);
}

const MOD = "mod";

const LAYOUT: Cell[][] = [
  [
    ["Esc", 1, [0x1b], "nav"],
    ...Array.from({ length: 12 }, (_, i): Cell => [`F${i + 1}`, 1, [0x70 + i], "fn"]),
    ["Del", 1, [0x2e], "nav"],
    ["Ins", 1, [0x2d], "nav"],
  ],
  [
    ["~", 1, [0xc0]],
    ...chars("1234567890"),
    ["-", 1, [0xbd]],
    ["=", 1, [0xbb]],
    ["⌫", 2, [0x08], "nav"],
  ],
  [
    ["↹", 1.5, [0x09], MOD, "Tab"],
    ...chars("QWERTYUIOP"),
    ["[", 1, [0xdb]],
    ["]", 1, [0xdd]],
    ["\\", 1.5, [0xdc]],
  ],
  [
    ["⇪", 1.75, [0x14], MOD, "Caps"],
    ...chars("ASDFGHJKL"),
    [";", 1, [0xba]],
    ["'", 1, [0xde]],
    ["↵", 2.25, [0x0d], "nav"],
  ],
  [
    ["⇧", 2.25, [0x10, 0xa0], MOD],
    ...chars("ZXCVBNM"),
    [",", 1, [0xbc]],
    [".", 1, [0xbe]],
    ["/", 1, [0xbf]],
    ["⇧", 1.75, [0xa1], MOD],
    ["↑", 1, [0x26], "nav"],
  ],
  [
    ["Ctrl", 1.25, [0x11, 0xa2], MOD],
    ["Win", 1.25, [0x5b], MOD],
    ["Alt", 1.25, [0x12, 0xa4], MOD],
    ["", 6.25, [0x20], "space", "␣"],
    ["Alt", 1.25, [0xa5], MOD],
    ["←", 1.25, [0x25], "nav"],
    ["↓", 1.25, [0x28], "nav"],
    ["→", 1.25, [0x27], "nav"],
  ],
];

export const KEYS: KeySpec[] = [];
export const KEY_BY_VK = new Map<number, KeySpec>();

LAYOUT.forEach((row, rowIndex) => {
  let u = 0;
  for (const [label, w, vks, kind = "char", bubble] of row) {
    const id = `${kind === "char" ? label.toUpperCase() : label || "space"}:${rowIndex}:${u}`;
    const spec: KeySpec = {
      id,
      label,
      bubble: bubble ?? label,
      // Layout marks exactly the gaming cluster + Enter with
      // accent 'orange'; the rest of the modifiers are 'mod'.
      orange: label === "W" || label === "A" || label === "S" || label === "D" || label === "↵",
      u,
      w,
      row: rowIndex,
      kind,
      vks,
    };
    KEYS.push(spec);
    for (const vk of vks) {
      // Left and right Shift/Ctrl/Alt share a row slot but are distinct VKs,
      // so both point at the same keycap.
      if (!KEY_BY_VK.has(vk)) KEY_BY_VK.set(vk, spec);
    }
    u += w;
  }
});
