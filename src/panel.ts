import { invoke } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  DEFAULT_EQUIPPED,
  REGISTRY,
  UNEQUIPPED,
  type AnchorName,
  type Decoration,
  type Mount
} from "./decorations";
import { SKINS, type SkinId } from "./engine";
import { DEFAULTS, IN_SHELL, loadSettings, saveSettings, type Settings } from "./settings";
import type { UpdateInfo, UpdateProgressEvent } from "./updateToast";

/** Injected by Vite from package.json (see vite.config.ts). */
declare const __APP_VERSION__: string;

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

el<HTMLSpanElement>("appVersion").textContent = `v${__APP_VERSION__}`;

const scale = el<HTMLInputElement>("scale");
const opacity = el<HTMLInputElement>("opacity");
const scaleOut = el<HTMLSpanElement>("scaleOut");
const opacityOut = el<HTMLSpanElement>("opacityOut");
const items = Array.from(document.querySelectorAll<HTMLButtonElement>(".item[data-flag]"));
const facingPills = Array.from(
  document.querySelectorAll<HTMLButtonElement>('[data-group="kbFacing"] .pill')
);
const gazePills = Array.from(
  document.querySelectorAll<HTMLButtonElement>('[data-group="eyeGazeMode"] .pill')
);
const skinPills = el<HTMLDivElement>("skinPills");
const skinButtons = (Object.keys(SKINS) as SkinId[]).map((id) => {
  const button = document.createElement("button");
  button.className = "pill";
  button.type = "button";
  button.textContent = SKINS[id].label;
  button.addEventListener("click", () => {
    settings.skin = id;
    void saveSettings(settings);
    sendPreview();
    render();
  });
  skinPills.append(button);
  return { button, id };
});
const decoBlock = el<HTMLDivElement>("deco");
const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>(".tab"));
const panes = Array.from(document.querySelectorAll<HTMLElement>(".tab-pane"));

/** kbTilt is the only row that is not a plain boolean, so it is matched by string and handled apart. */
type Flag = "kbTilt" | "keyBubbles" | "clickBubbles" | "alwaysOnTop" | "clickThrough" | "paused";

let settings: Settings = { ...DEFAULTS, decorations: { equipped: {}, mounts: {}, occlude: {} } };

/** Paints the filled part of the track with a --pct custom property. */
function fill(input: HTMLInputElement) {
  const min = Number(input.min);
  const max = Number(input.max);
  const pct = ((Number(input.value) - min) / (max - min)) * 100;
  input.style.setProperty("--pct", `${pct.toFixed(2)}%`);
}

/** kbTilt is a two-value setting stored as an angle, so it reads as on/off here. */
function flagOn(flag: Flag): boolean {
  return flag === "kbTilt" ? settings.kbTilt > 0 : settings[flag];
}

function render() {
  scale.value = String(settings.scale);
  opacity.value = String(settings.opacity);
  fill(scale);
  fill(opacity);
  scaleOut.textContent = `${Math.round(settings.scale * 100)}%`;
  opacityOut.textContent = `${Math.round(settings.opacity * 100)}%`;
  facingPills.forEach((pill) =>
    pill.classList.toggle("active", pill.dataset.value === settings.kbFacing)
  );
  gazePills.forEach((pill) =>
    pill.classList.toggle("active", pill.dataset.value === settings.eyeGazeMode)
  );
  skinButtons.forEach(({ button, id }) => button.classList.toggle("active", id === settings.skin));
  items.forEach((item) => {
    const on = flagOn(item.dataset.flag as Flag);
    item.classList.toggle("on", on);
    item.setAttribute("aria-checked", String(on));
  });
  el<HTMLButtonElement>("mcpToggle").setAttribute("aria-checked", String(settings.mcpEnabled));
  el<HTMLDivElement>("mcpActions").hidden = !settings.mcpEnabled;
}

/** Slider drag previews live in the pet window without persisting anything;
 * The native window resizes once when the slider is released
 *  (preview/commit split). */
function sendPreview() {
  if (IN_SHELL) {
    void invoke("preview_settings", {
      skin: settings.skin,
      scale: settings.scale,
      opacity: settings.opacity,
      kbTilt: settings.kbTilt,
      kbFacing: settings.kbFacing,
      decorations: settings.decorations
    });
  } else {
    window.opener?.postMessage({ type: "pet-preview", ...settings }, "*");
  }
}

/* ------------------------------------------------------------------ 装饰 -- */

const ANCHOR_LABELS: Record<AnchorName, string> = {
  crown: "头顶",
  face: "面部",
  "ear.L": "左耳",
  "ear.R": "右耳",
  neck: "颈部",
  back: "背部",
  desk: "桌面"
};

/** dx/dy are design-space pixels measured along the anchor frame's own axes, and `scale` is capped
 *  at 0.9 rather than the calibration page's 1.2: past that the duck's ink clears the click-through
 *  silhouette (README 装饰) and the pet stops taking the drag. 件自己声明了 `scaleRange` 的，
 *  上下限按件走（见 `fieldsFor`）—— 面部件长在头里，不受这条上限约束。 */
const MOUNT_FIELDS: { key: keyof Mount; label: string; min: number; max: number; step: number }[] = [
  { key: "dx", label: "左右", min: -26, max: 26, step: 1 },
  { key: "dy", label: "上下", min: -12, max: 12, step: 1 },
  { key: "scale", label: "大小", min: 0.35, max: 0.9, step: 0.01 },
  { key: "tilt", label: "旋转", min: -180, max: 180, step: 1 }
];

/** 每件装饰的滑杆规格：只有 `大小` 的上下限会变，其余三行全局统一。 */
function fieldsFor(d: Decoration) {
  const range = d.scaleRange;
  if (!range) return MOUNT_FIELDS;
  return MOUNT_FIELDS.map((f) => (f.key === "scale" ? { ...f, min: range[0], max: range[1] } : f));
}

function mountText(key: keyof Mount, v: number): string {
  if (key === "scale") return `${Math.round(v * 100)}%`;
  if (key === "tilt") return `${v.toFixed(0)}°`;
  return v.toFixed(0);
}

/** The slider works in degrees, the Mount stores radians (`applyMount` rotates by it directly), so
 *  every read and write of `tilt` crosses this pair. Leaving it raw made one notch 57°. */
const DEG = 57.29578;
const shown = (key: keyof Mount, m: Mount) => (key === "tilt" ? m.tilt * DEG : m[key]);
const stored = (key: keyof Mount, v: number) => (key === "tilt" ? v / DEG : v);

/** What the pet really wears: the saved override if there is one, else the value shipped in the
 *  decoration file. Mirrors the merge in drawLayer, so the sliders always start on the live pose. */
function effectiveMount(d: Decoration): Mount {
  return { ...d.mount, ...settings.decorations.mounts[d.id] };
}

/* Occlusion is deliberately not exposed here: the `occlude` map stays in the settings and
   drawLayer path, so the shipped default (occlusion on) is what a fresh install gets, a stored
   `false` still applies, and the panel simply has no row that can write it. */

function equippedAs(anchor: AnchorName): string {
  return (
    settings.decorations.equipped[anchor] ?? DEFAULT_EQUIPPED[anchor] ?? UNEQUIPPED
  );
}

function headLabel(text: string) {
  const head = document.createElement("div");
  head.className = "head";
  const name = document.createElement("span");
  name.className = "name";
  name.textContent = text;
  head.append(name);
  return head;
}

function sub(label: string, value: string) {
  const head = headLabel(label);
  const chip = document.createElement("span");
  chip.className = "chip";
  chip.textContent = value;
  head.append(chip);
  return { head, chip };
}

function ticks(spec: { min: number; max: number }, mid: string) {
  const box = document.createElement("div");
  box.className = "ticks";
  for (const text of [`${spec.min}`, mid, `${spec.max}`]) {
    const s = document.createElement("span");
    s.textContent = text;
    box.append(s);
  }
  return box;
}

function equipPills(anchor: AnchorName) {
  const pills = document.createElement("div");
  pills.className = "pills";
  const buttons: { button: HTMLButtonElement; value: string }[] = [];
  const choices = [
    { value: UNEQUIPPED, label: "不装" },
    ...REGISTRY.filter((d) => d.anchor === anchor).map((d) => ({ value: d.id, label: d.label }))
  ];
  for (const choice of choices) {
    const button = document.createElement("button");
    button.className = "pill";
    button.type = "button";
    button.textContent = choice.label;
    button.addEventListener("click", () => {
      setEquipped(anchor, choice.value);
    });
    buttons.push({ button, value: choice.value });
    pills.append(button);
  }
  return { pills, buttons };
}

function setEquipped(anchor: AnchorName, id: string) {
  settings.decorations = {
    ...settings.decorations,
    equipped: { ...settings.decorations.equipped, [anchor]: id }
  };
  void saveSettings(settings);
  sendPreview();
  renderDeco();
}

function mountSlider(d: Decoration, spec: (typeof MOUNT_FIELDS)[number]) {
  const value = shown(spec.key, effectiveMount(d));
  const { head, chip } = sub(spec.label, mountText(spec.key, value));
  const box = document.createElement("div");
  box.className = "slider";
  const input = document.createElement("input");
  input.type = "range";
  input.min = String(spec.min);
  input.max = String(spec.max);
  input.step = String(spec.step);
  input.value = String(value);
  box.append(input, ticks(spec, mountText(spec.key, shown(spec.key, d.mount))));

  const paint = () => {
    chip.textContent = mountText(spec.key, Number(input.value));
    fill(input);
  };
  input.addEventListener("input", () => {
    settings.decorations = {
      ...settings.decorations,
      mounts: {
        ...settings.decorations.mounts,
        [d.id]: { ...effectiveMount(d), [spec.key]: stored(spec.key, Number(input.value)) }
      }
    };
    paint();
    sendPreview();
  });
  for (const ev of ["change", "pointerup"]) {
    input.addEventListener(ev, () => void saveSettings(settings));
  }
  paint();
  return { head, box };
}

/** Rebuilt from the registry whenever the choice changes, so the Mount rows only exist for a piece
 *  that is actually worn and a new decoration needs no markup here. */
function renderDeco() {
  decoBlock.replaceChildren();
  for (const anchor of [...new Set(REGISTRY.map((d) => d.anchor))]) {
    const card = document.createElement("div");
    card.className = "card";
    const { pills, buttons } = equipPills(anchor);
    card.append(headLabel(ANCHOR_LABELS[anchor]), pills);
    const worn = REGISTRY.find(
      (d) => d.anchor === anchor && d.id === equippedAs(anchor)
    );
    if (worn) {
      const divider = document.createElement("div");
      divider.className = "divider";
      card.append(divider);
      for (const spec of fieldsFor(worn)) {
        const row = mountSlider(worn, spec);
        card.append(row.head, row.box);
      }
    }
    buttons.forEach((b) => b.button.classList.toggle("active", b.value === equippedAs(anchor)));
    decoBlock.append(card);
  }
  if (!decoBlock.childElementCount) {
    const empty = document.createElement("div");
    empty.className = "name";
    empty.textContent = "还没有可用的装饰";
    decoBlock.append(empty);
  }
}

for (const tab of tabs) {
  tab.addEventListener("click", () => {
    const name = tab.dataset.tab;
    tabs.forEach((t) => t.classList.toggle("active", t === tab));
    panes.forEach((p) => (p.hidden = p.dataset.pane !== name));
  });
}

scale.addEventListener("input", () => {
  settings.scale = Number(scale.value);
  render();
  sendPreview();
});
opacity.addEventListener("input", () => {
  settings.opacity = Number(opacity.value);
  render();
  sendPreview();
});
for (const slider of [scale, opacity]) {
  slider.addEventListener("change", () => void saveSettings(settings));
  slider.addEventListener("pointerup", () => void saveSettings(settings));
}

for (const pill of facingPills) {
  pill.addEventListener("click", () => {
    settings.kbFacing = pill.dataset.value === "viewer" ? "viewer" : "cat";
    void saveSettings(settings);
    render();
  });
}

for (const pill of gazePills) {
  pill.addEventListener("click", () => {
    settings.eyeGazeMode = pill.dataset.value === "window" ? "window" : "screen";
    void saveSettings(settings);
    render();
  });
}

for (const item of items) {
  item.addEventListener("click", () => {
    const flag = item.dataset.flag as Flag;
    if (flag === "kbTilt") settings.kbTilt = settings.kbTilt > 0 ? 0 : 3.4;
    else settings[flag] = !settings[flag];
    void saveSettings(settings);
    render();
  });
}

const mcpToggle = el<HTMLButtonElement>("mcpToggle");
const mcpHint = el<HTMLDivElement>("mcpHint");
mcpToggle.addEventListener("click", () => {
  settings.mcpEnabled = !settings.mcpEnabled;
  void saveSettings(settings);
  render();
});

async function copyText(text: string, success: string) {
  try {
    // execCommand works in the Tauri WebView without adding a clipboard plugin/permission.
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.append(area);
    area.select();
    const copied = document.execCommand("copy");
    area.remove();
    if (!copied) throw new Error("copy failed");
    mcpHint.textContent = success;
  } catch {
    mcpHint.textContent = "复制失败，请检查剪贴板权限。";
  }
}

el<HTMLButtonElement>("copyMcp").addEventListener("click", () => {
  if (!IN_SHELL) {
    void copyText(JSON.stringify({ mcpServers: { MoyuCat: { command: "MoyuCat.exe", args: ["--mcp"] } } }, null, 2), "已复制 stdio 配置模板；实机面板会填入当前程序完整路径。");
    return;
  }
  void invoke<string>("get_mcp_config").then((config) => copyText(config, "stdio MCP 配置已复制；AI 客户端会启动 MoyuCat --mcp。"));
});
el<HTMLButtonElement>("copyHttpMcp").addEventListener("click", () => {
  if (!IN_SHELL) {
    void copyText(JSON.stringify({ mcpServers: { MoyuCat: { type: "http", url: "http://127.0.0.1:27422/mcp" } } }, null, 2), "HTTP MCP 配置已复制；需要先启动 MoyuCat 本体。");
    return;
  }
  void invoke<string>("get_http_mcp_config").then((config) => copyText(config, "HTTP MCP 配置已复制；保持 MoyuCat 本体运行即可连接。"));
});
el<HTMLButtonElement>("copyAgentPrompt").addEventListener("click", () => {
  if (!IN_SHELL) {
    mcpHint.textContent = "浏览器预览无法生成实机 Hooks 配置，请打开 MoyuCat 设置面板。";
    return;
  }
  void invoke<string>("get_agent_setup_prompt").then((prompt) => copyText(prompt, "AI 联动配置已复制；发送给 AI，按当前客户端合并 Hooks 并验收。"));
});

const miscCard = el<HTMLDivElement>("miscCard");
const homeBtn = el<HTMLButtonElement>("home");
const shortcutBtn = el<HTMLButtonElement>("createShortcut");
if (IN_SHELL) {
  homeBtn.addEventListener("click", () => void invoke("go_home"));
  shortcutBtn.addEventListener("click", () => {
    if (shortcutBtn.disabled) return;
    shortcutBtn.disabled = true;
    void invoke<string>("create_desktop_shortcut")
      .then(() => flashButton(shortcutBtn, "已创建 ✓", "ok"))
      .catch(() => flashButton(shortcutBtn, "失败 ✕", "fail"));
  });
} else {
  miscCard.hidden = true;
}

/** Briefly swap a button's label then restore it, for one-shot action feedback. */
function flashButton(button: HTMLButtonElement, text: string, kind: "ok" | "fail", restore?: string) {
  const original = restore ?? button.textContent ?? "";
  button.textContent = text;
  button.classList.add(kind);
  window.setTimeout(() => {
    button.textContent = original;
    button.classList.remove(kind);
    button.disabled = false;
  }, 1800);
}
const checkUpdateBtn = el<HTMLButtonElement>("checkUpdate");
if (IN_SHELL) {
  checkUpdateBtn.addEventListener("click", () => {
    const btn = checkUpdateBtn;
    if (btn.disabled) return;
    btn.disabled = true;
    btn.textContent = "检查中…";
    void invoke<UpdateInfo>("check_for_update")
      .then((info) => {
        if (!info.hasUpdate) {
          // No new version: keep the result local to this button, no toast.
          flashButton(btn, "✓ 已是最新", "ok", "检查更新");
          return;
        }
        if (!info.assetReady) {
          // The release exists but its installer is still uploading; stay on the
          // button and let the user retry instead of opening a dead update card.
          flashButton(btn, "更新包准备中…", "ok", "检查更新");
          return;
        }
        // The toast lives in the pet window; hand the result back through the
        // same event the Rust background checker uses.
        const ev: UpdateProgressEvent = {
          stage: "available",
          message: `发现新版本 v${info.latestVersion}`,
          info
        };
        return emit("moyu-update-status", ev).then(() => {
          btn.disabled = false;
          btn.textContent = "检查更新";
        });
      })
      .catch(() => {
        flashButton(btn, "检查失败 ✕", "fail", "检查更新");
      });
  });
} else {
  checkUpdateBtn.style.display = "none";
}
el<HTMLButtonElement>("quit").addEventListener("click", () => {
  if (IN_SHELL) void invoke("quit");
  else {
    // The preview pet page opened this panel, so it is script-closable; the
    // panel always closes itself.
    window.opener?.close();
    window.close();
  }
});

if (IN_SHELL) {
  const win = getCurrentWindow();
  // Hide, not close: the panel webview stays alive so the next open is instant
  // and a dismissal during a pet drag can never tear down a WebView2.
  el<HTMLButtonElement>("tbClose").addEventListener("click", () => void win.hide());
} else {
  // Browser popups have their own chrome; a fake titlebar would be dead weight.
  document.body.classList.add("web");
}

renderDeco();
void loadSettings().then((loaded) => {
  settings = loaded;
  render();
  renderDeco();
});
