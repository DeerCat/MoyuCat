import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { Facing, GazeMode, SkinId } from "./engine";
import type { AnchorName, Mount } from "./decorations/types";

/** Mirrors the Rust `Decorations`. All three maps are sparse: an absent entry means the decoration's
 *  own shipped default applies, so this only ever carries what was actually changed. */
export interface DecorationSettings {
  equipped: Partial<Record<AnchorName, string>>;
  mounts: Record<string, Mount>;
  /** `false` draws the piece behind the whole cat; a missing key keeps its shipped layer. */
  occlude: Record<string, boolean>;
}

export interface Settings {
  /** Coat id from `SKINS`; an unknown id falls back to the black cat. */
  skin: SkinId;
  scale: number;
  opacity: number;
  alwaysOnTop: boolean;
  clickThrough: boolean;
  paused: boolean;
  kbTilt: number;
  kbFacing: Facing;
  eyeGazeMode: GazeMode;
  keyBubbles: boolean;
  clickBubbles: boolean;
  decorations: DecorationSettings;
  /** Allows AI clients to call the local MCP status tool. */
  mcpEnabled: boolean;
  x: number;
  y: number;
}

export const IN_SHELL = "__TAURI_INTERNALS__" in window;

const STORAGE_KEY = "pet-settings:v1";

/** Mirrors the Rust `Settings::default`; the browser preview has no backend to ask. Exported so
 *  the panel starts from the same object instead of a second copy of the literal. */
export const DEFAULTS: Settings = {
  skin: "black",
  scale: 0.65,
  opacity: 1,
  alwaysOnTop: true,
  clickThrough: false,
  paused: false,
  kbTilt: 0,
  kbFacing: "cat",
  eyeGazeMode: "screen",
  keyBubbles: true,
  clickBubbles: true,
  decorations: { equipped: {}, mounts: {}, occlude: {} },
  mcpEnabled: true,
  x: -1,
  y: -1
};

/** The shell persists through the Rust backend; the browser preview falls back to
 *  localStorage so the panel works outside tauri:dev too. */
export async function loadSettings(): Promise<Settings> {
  if (!IN_SHELL) {
    // A fresh nested block every time: sharing DEFAULTS.decorations would let the panel's edits
    // rewrite the shipped defaults for the rest of the page's life.
    const fresh = (): Settings => ({
      ...DEFAULTS,
      decorations: { equipped: {}, mounts: {}, occlude: {} }
    });
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return fresh();
      const part = JSON.parse(raw) as Partial<Settings>;
      const base = fresh();
      // `decorations` is merged one level deep: a copy stored before the feature has no such key,
      // and a hand-edited one carrying only `equipped` must not leave `mounts` undefined.
      return {
        ...base,
        ...part,
        decorations: { ...base.decorations, ...(part.decorations ?? {}) }
      };
    } catch {
      return fresh();
    }
  }
  return invoke<Settings>("get_settings");
}

export function saveSettings(settings: Settings): Promise<void> {
  if (!IN_SHELL) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    return Promise.resolve();
  }
  return invoke("set_settings", { settings });
}

/** Live updates from the panel: the Rust `pet-settings` event in the shell, the
 *  cross-window `storage` event in the browser. */
export function onSettingsChanged(cb: (settings: Settings) => void): void {
  if (IN_SHELL) {
    void listen<Settings>("pet-settings", ({ payload }) => cb(payload));
  } else {
    window.addEventListener("storage", (e) => {
      if (e.key === STORAGE_KEY) void loadSettings().then(cb);
    });
  }
}
