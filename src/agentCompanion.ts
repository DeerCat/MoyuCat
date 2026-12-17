import { KEYS } from "./keyboard";
import type { PetEngine } from "./engine";

/** The six states an AI client can report. `idle` clears the visible bubble without a toast. */
export type AgentStatus = "working" | "thinking" | "waiting" | "done" | "error" | "idle";

export interface AgentEvent {
  status: AgentStatus;
  /** Overrides the state's default caption. Kept short by the engine's line wrapper. */
  text?: string;
  /** Sessions keep independent state; the engine shows one current bubble and typing starts if any session is working. */
  session?: string;
  /** AI client name displayed on the bubble. Falls back to the session identifier when absent. */
  source?: string;
}

interface Tone {
  caption: string;
  color: string;
  ink: string;
  icon: string;
  /** Seconds before the bubble ages out. */
  life: number;
  typing: boolean;
  sound: boolean;
  /** Temporary head tilt in radians, applied as a short reaction and then released. */
  tilt: number;
}

const TONES: Record<AgentStatus, Tone> = {
  working: { caption: "写代码中…", color: "#c8f538", ink: "#e9ff9b", icon: "💻", life: 180, typing: true, sound: false, tilt: 0 },
  thinking: { caption: "思考中…", color: "#72c4ff", ink: "#cdeaff", icon: "🧠", life: 180, typing: false, sound: false, tilt: -0.09 },
  waiting: { caption: "等你确认操作", color: "#ffbf47", ink: "#ffe09e", icon: "⏳", life: 180, typing: false, sound: true, tilt: 0.07 },
  done: { caption: "任务完成！", color: "#6ee79a", ink: "#c7ffd9", icon: "✅", life: 6.5, typing: false, sound: true, tilt: 0 },
  error: { caption: "任务出错了", color: "#ff6666", ink: "#ffc5c5", icon: "❌", life: 8.5, typing: false, sound: true, tilt: 0.05 },
  idle: { caption: "", color: "#6b6f78", ink: "#f2f4f8", icon: "🐾", life: 0, typing: false, sound: false, tilt: 0 }
};

/** Shared so the preview page can render the same tone/caption without a second table. */
export function agentTone(status: AgentStatus): Tone {
  return TONES[status] ?? TONES.idle;
}

interface SessionState {
  status: AgentStatus;
  text: string;
  count: number;
}

const REAL_INPUT_PAUSE_MS = 2400;
const MOOD_TILT_MS = 2600;

/**
 * Turns AI-side status events into the cat's behaviour. Deliberately decoupled in three layers:
 * the event is normalised here, the engine only stores/paints bubbles and accepts synthetic keys,
 * and the renderer never knows an agent exists. Synthetic presses call `keyDown`/`keyUp` directly,
 * so they never travel through `pet-input` and cannot self-interrupt; real input arrives through
 * `notifyRealInput` and suspends typing for a short grace period, always winning over the agent.
 */
export class AgentCompanion {
  private sessions = new Map<string, SessionState>();
  private typing = false;
  private pausedUntil = 0;
  private timer = 0;
  private moodTiltTimer = 0;
  private audio: AudioContext | null = null;
  private readonly charVks = KEYS.filter((k) => k.kind === "char").map((k) => k.vks[0]);

  constructor(private engine: PetEngine) {}

  /** Normalise and dispatch one status event. Unknown statuses fall back to idle. */
  handle(event: AgentEvent) {
    const status: AgentStatus = event.status in TONES ? event.status : "idle";
    const tone = TONES[status];
    const session = event.session ?? "default";
    const text = event.text || tone.caption;
    const prev = this.sessions.get(session);
    const count = prev && prev.status === status && prev.text === text ? prev.count + 1 : 1;

    if (status === "idle") {
      this.sessions.delete(session);
      this.engine.clearAgentMessages();
    } else {
      this.sessions.set(session, { status, text, count });
      this.engine.showAgentMessage(text, tone.color, tone.icon, count, tone.life * 1000, undefined, tone.ink, event.source || session);
    }

    const anyWorking = [...this.sessions.values()].some((s) => TONES[s.status].typing);
    this.applyMoodTilt(anyWorking ? 0 : [...this.sessions.values()].reduce((t, s) => t + TONES[s.status].tilt, 0));
    if (tone.sound) this.chime(status);
    this.setTyping(anyWorking);
  }

  /** Called from the real-input listener. Pauses synthetic typing so the two never fight. */
  notifyRealInput() {
    this.pausedUntil = performance.now() + REAL_INPUT_PAUSE_MS;
    window.clearTimeout(this.timer);
    if (this.typing) this.schedule();
  }

  /** Drop everything: used on quit/reset and by the preview's "stop" control. */
  stop() {
    this.setTyping(false);
    this.sessions.clear();
    this.engine.clearAgentMessages();
    this.applyMoodTilt(0);
  }

  /** A tilt is a reaction, not a held pose: release it even if no later status arrives. */
  private applyMoodTilt(tilt: number) {
    window.clearTimeout(this.moodTiltTimer);
    this.engine.setMoodTilt(tilt);
    if (tilt === 0) return;
    this.moodTiltTimer = window.setTimeout(() => {
      this.moodTiltTimer = 0;
      this.engine.setMoodTilt(0);
    }, MOOD_TILT_MS);
  }

  get state() {
    return {
      typing: this.typing,
      pausedFor: Math.max(0, this.pausedUntil - performance.now()),
      sessions: [...this.sessions.entries()].map(([id, s]) => ({ id, ...s }))
    };
  }

  private setTyping(on: boolean) {
    if (on === this.typing) return;
    this.typing = on;
    window.clearTimeout(this.timer);
    if (on) this.schedule();
  }

  /** One group at a time: a run of 3–13 keys, then a short rest. Every group ends with an
   *  Enter about a third of the time, which reads as "finishing a line of code". */
  private schedule() {
    window.clearTimeout(this.timer);
    if (!this.typing) return;
    const now = performance.now();
    if (now < this.pausedUntil) {
      this.timer = window.setTimeout(() => this.schedule(), this.pausedUntil - now + 20);
      return;
    }
    const groupLength = 3 + Math.floor(Math.random() * 11);
    let i = 0;
    const next = () => {
      if (!this.typing) return;
      const t = performance.now();
      if (t < this.pausedUntil) {
        this.timer = window.setTimeout(() => this.schedule(), this.pausedUntil - t + 20);
        return;
      }
      if (i >= groupLength) {
        if (Math.random() < 0.32) this.tap(0x0d);
        this.timer = window.setTimeout(() => this.schedule(), 320 + Math.random() * 620);
        return;
      }
      this.tap(this.charVks[Math.floor(Math.random() * this.charVks.length)]);
      i++;
      this.timer = window.setTimeout(next, 62 + Math.random() * 92);
    };
    next();
  }

  private tap(vk: number) {
    const t = performance.now();
    this.engine.keyDown(vk, false, t);
    window.setTimeout(() => this.engine.keyUp(vk), 48 + Math.random() * 34);
  }

  /** Tiny synthesised chime; no audio assets. Browsers allow it after the first user gesture. */
  private chime(status: AgentStatus) {
    try {
      this.audio ??= new AudioContext();
      if (this.audio.state === "suspended") void this.audio.resume();
      const notes: Partial<Record<AgentStatus, number[]>> = {
        waiting: [660, 660],
        done: [523, 659, 784],
        error: [392, 294]
      };
      const seq = notes[status] ?? [];
      seq.forEach((hz, i) => {
        const osc = this.audio!.createOscillator();
        const gain = this.audio!.createGain();
        osc.type = "sine";
        osc.frequency.value = hz;
        const at = this.audio!.currentTime + i * 0.09;
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(0.06, at + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.12);
        osc.connect(gain).connect(this.audio!.destination);
        osc.start(at);
        osc.stop(at + 0.14);
      });
    } catch {
      // Audio is decoration; a blocked AudioContext must never break the state dispatch.
    }
  }
}
