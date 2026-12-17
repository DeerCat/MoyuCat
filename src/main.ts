import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { PetEngine, skinById, type Facing, type FrameInfo, type SkinId } from "./engine";
import { AgentCompanion, type AgentEvent, type AgentStatus } from "./agentCompanion";
import { drawLayer, DEFAULT_EQUIPPED } from "./decorations";
import {
  IN_SHELL,
  loadSettings,
  onSettingsChanged,
  type DecorationSettings,
  type Settings
} from "./settings";
import { UpdateToast, type UpdateProgressEvent } from "./updateToast";

interface InputEvent {
  t: "keyDown" | "keyUp" | "mouseDown" | "mouseUp" | "mouseMove" | "mouseWheel";
  vk?: number;
  repeat?: boolean;
  button?: string;
  nx?: number;
  ny?: number;
  rx?: number;
  ry?: number;
  delta?: number;
  horizontal?: boolean;
}

const BUDGET: Record<FrameInfo["tier"], number> = {
  action: 16.67,
  ambient: 44,
  idle: 66,
  sleep: 250
};

const canvas = document.getElementById("pet") as HTMLCanvasElement;
// Loading the dev URL in an ordinary browser has no Tauri internals; IN_SHELL (settings.ts)
// gates every api call so nothing throws during module evaluation.
const win = IN_SHELL ? getCurrentWindow() : null;
const engine = new PetEngine(canvas);
// AI companion: turns status events into synthetic typing + speech bubbles. Real input always
// wins (see the pet-input listener below), so the agent can never fight the user's keyboard.
const agent = new AgentCompanion(engine);
// The one line that puts decorations into the scene: the engine owns where and when, the registry
// owns what. `decorations` is read per frame rather than re-wired, so equipping or re-scaling a
// piece takes effect on the next tick without touching the engine.
/** Filled by the first applySettings; until then nothing is painted, so a piece the user
 *  unequipped can never flash for a frame before the stored settings arrive. */
let decorations: DecorationSettings | null = null;
engine.onLayer = (layer, ctx, state) => {
  if (!decorations) return;
  drawLayer(
    ctx,
    layer,
    (name) => engine.anchorFrame(name),
    decorations.equipped,
    decorations.mounts,
    decorations.occlude,
    state
  );
};

let running = false;
let positionSaveTimer = 0;
// The setRenderScale carries the window scale itself, so the viewport
// cap tracks the same value Rust sizes the window with; 1 covers startup, before get_settings
// lands, for every scale <= 1.
let renderScale = 1;
const updateToast = new UpdateToast();

function resize() {
  engine.resize(window.innerWidth, window.innerHeight, window.devicePixelRatio || 1, renderScale);
}

function loop() {
  if (!running) return;
  const info = engine.frame(performance.now());
  if (info.frozen) {
    running = false;
    return;
  }
  window.setTimeout(() => requestAnimationFrame(loop), BUDGET[info.tier]);
}

function wake() {
  if (running) return;
  running = true;
  requestAnimationFrame(loop);
}

/** A stored `equipped` only names the slots the user touched, so any shipped default still shows
 *  through where the map stays silent (there is none today); the reserved id "none"
 *  (decorations/index.ts) is how the panel empties one. `mounts` replaces wholesale so a
 *  reset-to-factory can clear overrides. */
function setDecorations(part?: Partial<DecorationSettings>) {
  if (!part) return;
  decorations = {
    equipped: { ...DEFAULT_EQUIPPED, ...part.equipped },
    mounts: { ...part.mounts },
    occlude: { ...part.occlude }
  };
}

function applySettings(s: Settings) {
  engine.setSkin(skinById(s.skin));
  engine.setPaused(s.paused);
  engine.setKbTilt(s.kbTilt);
  engine.setKbFacing(s.kbFacing);
  engine.setGazeMode(s.eyeGazeMode);
  engine.keyBubbles = s.keyBubbles;
  engine.clickBubbles = s.clickBubbles;
  setDecorations(s.decorations);
  if (s.clickThrough) {
    // No DOM pointer events reach a click-through window, so the cursor
    // classes would otherwise freeze on whatever the last hover left.
    canvas.classList.remove("pet-hover", "kb-key-hover", "agent-close-hover", "pet-dragging");
  }
  if (s.scale !== renderScale) {
    renderScale = s.scale;
    resize();
  }
  // One uniform alpha on the composited canvas texture;
  // the scene itself always draws opaque so fills never stack seams.
  canvas.style.opacity = String(s.opacity);
  wake();
}

/** What the panel streams while a control is being tried out; every field is
 *  optional so a partial payload only touches its own effect. */
type Preview = {
  skin?: SkinId;
  scale?: number;
  opacity?: number;
  kbTilt?: number;
  kbFacing?: Facing;
  decorations?: Partial<DecorationSettings>;
};

/** Panel slider drag: render locally without persisting or resizing the window.
 *  scale previews bottom-right-anchored inside the old window (fit-capped, same
 * as in the reference); the real window resize happens once on commit. */
function applyPreview(p: Preview) {
  if (p.skin) engine.setSkin(skinById(p.skin));
  if (Number.isFinite(p.scale) && p.scale !== renderScale) {
    renderScale = p.scale!;
    resize();
  }
  if (Number.isFinite(p.opacity)) canvas.style.opacity = String(p.opacity);
  if (Number.isFinite(p.kbTilt)) engine.setKbTilt(p.kbTilt!);
  if (p.kbFacing) engine.setKbFacing(p.kbFacing);
  setDecorations(p.decorations);
  wake();
}

function schedulePositionSave() {
  window.clearTimeout(positionSaveTimer);
  // startDragging hands the mouse to the window manager, so no pointerup is
  // delivered here; sample the position shortly after instead.
  positionSaveTimer = window.setTimeout(() => void invoke("save_position"), 700);
}

const BUTTON = ["left", "middle", "right", "x1", "x2"];

/** Dev-only path: feed the engine from this tab instead of the global hooks. */
function attachBrowserInput() {
  // keyCode is deprecated, but its numbering matches the Windows VK codes the
  // engine already keys on, so no lookup table is needed here.
  window.addEventListener("keydown", (e) => {
    engine.keyDown(e.keyCode, e.repeat, performance.now());
    wake();
  });
  window.addEventListener("keyup", (e) => {
    engine.keyUp(e.keyCode);
    wake();
  });
  window.addEventListener("pointermove", (e) => {
    // The browser has no way to see a cursor outside the page, so the screen basis and the window
    // basis collapse onto the page itself: the screen half is disabled for the same reason
    // (catEngine.ts:5042 gates on !embedded).
    const rel = engine.clientToWindow(e.clientX, e.clientY);
    engine.mouseMove(
      e.clientX / window.innerWidth,
      e.clientY / window.innerHeight,
      rel.x,
      rel.y,
      performance.now()
    );
    wake();
  });
  window.addEventListener("pointerdown", (e) => {
    engine.mouseDown(BUTTON[e.button] ?? "left", performance.now());
    wake();
  });
  window.addEventListener("pointerup", (e) => {
    engine.mouseUp(BUTTON[e.button] ?? "left", performance.now());
    wake();
  });
  window.addEventListener(
    "wheel",
    (e) => {
      engine.mouseWheel(e.deltaY !== 0 ? e.deltaY : e.deltaX, performance.now());
      wake();
    },
    { passive: true }
  );
}

resize();
window.addEventListener("resize", () => {
  resize();
  wake();
});

/** A keycap click plays the press animation, and moving
 *  this far in any direction hands the gesture to the window drag. */
const DRAG_THRESHOLD_PX = 6;
let keyPress: { vk: number; x: number; y: number } | null = null;

function releaseKeyPress() {
  if (!keyPress) return;
  const vk = keyPress.vk;
  keyPress = null;
  engine.keyUp(vk);
  wake();
}

/** The hand follows the cat's own zones and the pointer
 *  only the keycaps, so the cursor says what the press would grab. */
function updateCursorClasses(clientX: number, clientY: number) {
  const overClose = engine.hitAgentCloseAt(clientX, clientY);
  const overKey = !overClose && engine.hitKeyAt(clientX, clientY) !== null;
  canvas.classList.toggle("agent-close-hover", overClose);
  canvas.classList.toggle("kb-key-hover", overKey);
  canvas.classList.toggle("pet-hover", !overClose && !overKey && engine.hitCatZoneAt(clientX, clientY) !== null);
}

function beginWindowDrag() {
  if (!win) return;
  engine.dismissPhone();
  canvas.classList.add("pet-dragging");
  void win.startDragging();
  schedulePositionSave();
}

canvas.addEventListener("pointerdown", (e) => {
  if (e.button !== 0) return;
  if (engine.hitAgentCloseAt(e.clientX, e.clientY)) {
    engine.dismissAgentMessage();
    canvas.classList.remove("agent-close-hover");
    wake();
    return;
  }
  const hit = engine.hitPropAt(e.clientX, e.clientY);
  if (hit === "keyboard") {
    const key = engine.hitKeyAt(e.clientX, e.clientY);
    if (key) {
      releaseKeyPress();
      keyPress = { vk: key.vks[0], x: e.clientX, y: e.clientY };
      engine.keyDown(key.vks[0], false, performance.now(), true);
      wake();
      return;
    }
  }
  // The pointer plate is not a grab handle; the
  // shell border and the rest of the cat drag immediately.
  if (hit === "mouse") return;
  beginWindowDrag();
});

window.addEventListener("pointermove", (e) => {
  if (keyPress) {
    if (Math.hypot(e.clientX - keyPress.x, e.clientY - keyPress.y) < DRAG_THRESHOLD_PX) return;
    const vk = keyPress.vk;
    keyPress = null;
    engine.keyUp(vk);
    wake();
    beginWindowDrag();
    return;
  }
  updateCursorClasses(e.clientX, e.clientY);
});

function endWindowDrag() {
  // The native drag loop can swallow the DOM pointerup, so the global hook
  // clears the same class in the pet-input listener.
  canvas.classList.remove("pet-dragging");
  releaseKeyPress();
}
window.addEventListener("pointerup", endWindowDrag);
window.addEventListener("pointercancel", endWindowDrag);

document.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  if (IN_SHELL) void invoke("show_panel");
  // Named target reuses and focuses an already-open preview panel; 298 matches PANEL_W.
  else window.open("panel.html", "MoyuCatPanel", "width=298,height=471");
});

if (IN_SHELL) {
  void listen<InputEvent>("pet-input", ({ payload }) => {
    const t = performance.now();
    // A real key/mouse event suspends agent typing for a short grace period; synthetic presses
    // never enter this listener (the controller calls the engine directly), so no self-interrupt.
    agent.notifyRealInput();
    switch (payload.t) {
      case "keyDown":
        engine.keyDown(payload.vk!, !!payload.repeat, t);
        break;
      case "keyUp":
        engine.keyUp(payload.vk!);
        break;
      case "mouseMove":
        engine.mouseMove(payload.nx!, payload.ny!, payload.rx ?? 0.5, payload.ry ?? 0.5, t);
        break;
      case "mouseDown":
        engine.mouseDown(payload.button!, t);
        break;
      case "mouseUp":
        engine.mouseUp(payload.button!, t);
        canvas.classList.remove("pet-dragging");
        break;
      case "mouseWheel":
        engine.mouseWheel(payload.delta!, t);
        break;
    }
    wake();
  });
  void listen<AgentEvent>("pet-agent-event", ({ payload }) => {
    agent.handle({ status: payload.status as AgentStatus, text: payload.text, session: payload.session, source: payload.source });
    wake(); // a frozen sleeping pet must start rendering again to show the event
  });
  void listen<Preview>("pet-preview", ({ payload }) => applyPreview(payload));
  void listen<UpdateProgressEvent>("moyu-update-status", ({ payload }) =>
    updateToast.handleEvent(payload)
  );
  // The AI bubble floats above the cat silhouette, so the window is click-through there by
  // default. Mirror its current bounds to Rust while visible so the close button is clickable.
  let lastBubbleKey: string | null = null;
  window.setInterval(() => {
    const bounds = engine.getAgentBubbleBounds();
    const key = bounds ? bounds.map((v) => v.toFixed(4)).join(",") : "none";
    if (key === lastBubbleKey) return;
    lastBubbleKey = key;
    void invoke("set_agent_bubble_rect", { rect: bounds });
  }, 120);
} else {
  attachBrowserInput();
  window.addEventListener("message", (e) => {
    const data = e.data as ({ type?: string } & Preview) | null;
    if (data?.type === "pet-preview") applyPreview(data);
  });
}

onSettingsChanged(applySettings);
// Wait for the stored settings before the first paint: painting the built-in defaults first
// would flash anything the user unequipped (or a coat/scale they changed) for a frame.
void loadSettings().then(applySettings);
// Safety net in case the settings IPC never answers; applySettings wakes the loop normally.
window.setTimeout(() => wake(), 600);
