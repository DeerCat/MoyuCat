use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicI32, AtomicI64, AtomicI8, AtomicU64, Ordering};
use std::sync::mpsc::{sync_channel, RecvTimeoutError, SyncSender};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

const CHANNEL_CAP: usize = 256;
/// Mouse-move events are dropped unless the cursor moved more than this many
/// pixels and at least this many milliseconds since the last one we forwarded.
const MOUSE_MIN_PX: i32 = 2;
const MOUSE_MIN_MS: i64 = 30;

/// Coarse pet silhouette in window-normalised coordinates. The shell has to answer "is the cursor on
/// the cat" without a renderer, so this is deliberately a loose superset of the ink while the precise
/// zones (head / nose / tail / keycaps) stay in `engine.ts`, the same split makes
/// (lib.rs:8366). The cat ellipse is the union over the lean envelope rather than the rest pose:
/// `leanTarget` peaks at `leanCursor`/2 + `leanMouse` = 0.9 and `spinePoint` (engine.ts:996) turns
/// that into a +-36px head shift, so a rest-pose-sized ellipse would make a leaning cat refuse clicks
/// on its own head. `ry` up to 0.12 keeps the ear tips (design y 82) inside. Tail and desk bands carry
/// the sway/flick and both board facings.
const CAT_E: (f32, f32, f32, f32) = (0.47, 0.45, 0.27, 0.33);
const TAIL_R: (f32, f32, f32, f32) = (0.58, 0.40, 0.86, 0.72);
const DESK_R: (f32, f32, f32, f32) = (0.04, 0.65, 0.96, 0.92);

/// Idle re-check tick. Moves are event driven, but the window can also move under a cursor that has
/// not moved since (`go_home`, a scale change, a drag release), so re-read the cursor occasionally.
const IDLE_TICK: Duration = Duration::from_millis(250);

#[derive(Clone, Serialize)]
#[serde(tag = "t", rename_all = "camelCase")]
pub enum InputEvent {
    KeyDown { vk: u32, scan: u32, repeat: bool },
    KeyUp { vk: u32 },
    MouseDown { button: &'static str },
    MouseUp { button: &'static str },
    /// `nx/ny` is normalised over the whole virtual screen; `rx/ry` is normalised over the pet
    /// window and filled in by the dispatcher, which is the thread that owns window access. The
    /// 0.5 seed means "cursor dead centre" if a rect has never been read.
    MouseMove {
        x: i32,
        y: i32,
        nx: f32,
        ny: f32,
        rx: f32,
        ry: f32,
    },
    MouseWheel { delta: i32, horizontal: bool },
    /// Never forwarded to the webview: consumed by the dispatcher to dismiss
    /// the panel when a left click lands outside it.
    PanelProbe { x: i32, y: i32 },
}

static SENDER: OnceLock<SyncSender<InputEvent>> = OnceLock::new();
static PAUSED: AtomicBool = AtomicBool::new(false);
/// VK 0..255 as a bitmap, used to tell a fresh press from an auto-repeat.
static HELD: [AtomicU64; 4] = [
    AtomicU64::new(0),
    AtomicU64::new(0),
    AtomicU64::new(0),
    AtomicU64::new(0),
];
static LAST_MOVE_MS: AtomicI64 = AtomicI64::new(0);
static LAST_MOVE_X: AtomicI32 = AtomicI32::new(0);
static LAST_MOVE_Y: AtomicI32 = AtomicI32::new(0);
static VS_X: AtomicI32 = AtomicI32::new(0);
static VS_Y: AtomicI32 = AtomicI32::new(0);
static VS_W: AtomicI32 = AtomicI32::new(1);
static VS_H: AtomicI32 = AtomicI32::new(1);
/// Left button as the global hook last saw it. Kept in the hook rather than derived from the
/// forwarded events because those stop at the pause gate, and a press must stay latched either way.
static LBTN_DOWN: AtomicBool = AtomicBool::new(false);
/// The `clickThrough` setting: pin the window transparent instead of following the silhouette.
static LOCKED: AtomicBool = AtomicBool::new(false);
/// A visible update toast needs every button clickable, so force the whole window capturable
/// regardless of where the cursor is. Overrides the silhouette rule but not `clickThrough`.
static TOAST_OVERRIDE: AtomicBool = AtomicBool::new(false);
/// What was last pushed to the OS: -1 = never applied, 0 = capturing, 1 = click-through.
static CAPTURE: AtomicI8 = AtomicI8::new(-1);
/// AI companion bubble bounds in window-normalised coordinates `[x0, y0, x1, y1]` while a bubble
/// is on screen. The bubble floats above the cat, i.e. outside the silhouette below, so without
/// this rect its close button would sit in the click-through area and never receive a click.
static AGENT_BUBBLE: Mutex<Option<[f32; 4]>> = Mutex::new(None);

#[inline]
fn push(ev: InputEvent) {
    // Cursor moves bypass the pause gate: the dispatcher needs them to decide whether the window is
    // click-through even while the pet is frozen, and it drops their webview emit instead.
    if PAUSED.load(Ordering::Relaxed) && !matches!(ev, InputEvent::MouseMove { .. }) {
        return;
    }
    if let Some(tx) = SENDER.get() {
        // Bounded and non-blocking: a slow webview must never stall the hook
        // callback, or Windows starts dropping every low-level hook in the chain.
        let _ = tx.try_send(ev);
    }
}

#[cfg(windows)]
fn clear_held_keys() {
    for slot in HELD.iter() {
        slot.store(0, Ordering::Relaxed);
    }
}

#[cfg(windows)]
fn refresh_virtual_screen() {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetSystemMetrics, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN,
        SM_YVIRTUALSCREEN,
    };
    unsafe {
        VS_X.store(GetSystemMetrics(SM_XVIRTUALSCREEN), Ordering::Relaxed);
        VS_Y.store(GetSystemMetrics(SM_YVIRTUALSCREEN), Ordering::Relaxed);
        VS_W.store(GetSystemMetrics(SM_CXVIRTUALSCREEN).max(1), Ordering::Relaxed);
        VS_H.store(GetSystemMetrics(SM_CYVIRTUALSCREEN).max(1), Ordering::Relaxed);
    }
}

#[cfg(windows)]
unsafe extern "system" fn keyboard_proc(code: i32, wparam: usize, lparam: isize) -> isize {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, KBDLLHOOKSTRUCT, WM_KEYDOWN, WM_KEYUP, WM_SYSKEYDOWN, WM_SYSKEYUP,
    };

    if code >= 0 {
        let kb = &*(lparam as *const KBDLLHOOKSTRUCT);
        let msg = wparam as u32;
        if msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN {
            let vk = kb.vkCode & 0xFF;
            let bit = 1u64 << (vk & 63);
            let was_held = (HELD[((vk >> 6) & 3) as usize].fetch_or(bit, Ordering::Relaxed) & bit) != 0;
            push(InputEvent::KeyDown {
                vk,
                scan: kb.scanCode,
                repeat: was_held,
            });
        } else if msg == WM_KEYUP || msg == WM_SYSKEYUP {
            let vk = kb.vkCode & 0xFF;
            HELD[((vk >> 6) & 3) as usize].fetch_and(!(1u64 << (vk & 63)), Ordering::Relaxed);
            push(InputEvent::KeyUp { vk });
        }
    }

    CallNextHookEx(std::ptr::null_mut(), code, wparam, lparam)
}

#[cfg(windows)]
unsafe extern "system" fn mouse_proc(code: i32, wparam: usize, lparam: isize) -> isize {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, MSLLHOOKSTRUCT, WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MBUTTONDOWN,
        WM_MBUTTONUP, WM_MOUSEHWHEEL, WM_MOUSEMOVE, WM_MOUSEWHEEL, WM_RBUTTONDOWN, WM_RBUTTONUP,
        WM_XBUTTONDOWN, WM_XBUTTONUP,
    };

    if code >= 0 {
        let ms = &*(lparam as *const MSLLHOOKSTRUCT);
        match wparam as u32 {
            WM_MOUSEMOVE => {
                let last_x = LAST_MOVE_X.load(Ordering::Relaxed);
                let last_y = LAST_MOVE_Y.load(Ordering::Relaxed);
                let elapsed = (ms.time as i64).wrapping_sub(LAST_MOVE_MS.load(Ordering::Relaxed));
                if (ms.pt.x - last_x)
                    .abs()
                    .max((ms.pt.y - last_y).abs())
                    >= MOUSE_MIN_PX
                    && elapsed >= MOUSE_MIN_MS
                {
                    LAST_MOVE_MS.store(ms.time as i64, Ordering::Relaxed);
                    LAST_MOVE_X.store(ms.pt.x, Ordering::Relaxed);
                    LAST_MOVE_Y.store(ms.pt.y, Ordering::Relaxed);

                    if ms.pt.x < VS_X.load(Ordering::Relaxed)
                        || ms.pt.x >= VS_X.load(Ordering::Relaxed) + VS_W.load(Ordering::Relaxed)
                    {
                        // A monitor was added, removed or resized.
                        refresh_virtual_screen();
                    }
                    let w = VS_W.load(Ordering::Relaxed) as f32;
                    let h = VS_H.load(Ordering::Relaxed) as f32;
                    push(InputEvent::MouseMove {
                        x: ms.pt.x,
                        y: ms.pt.y,
                        nx: ((ms.pt.x - VS_X.load(Ordering::Relaxed)) as f32 / w).clamp(0.0, 1.0),
                        ny: ((ms.pt.y - VS_Y.load(Ordering::Relaxed)) as f32 / h).clamp(0.0, 1.0),
                        rx: 0.5,
                        ry: 0.5,
                    });
                }
            }
            WM_LBUTTONDOWN => {
                LBTN_DOWN.store(true, Ordering::Relaxed);
                push(InputEvent::MouseDown { button: "left" });
                // Panel dismissal has to work while the pet is paused too, so
                // the probe bypasses the pause gate. Consumed in Rust only.
                if let Some(tx) = SENDER.get() {
                    let _ = tx.try_send(InputEvent::PanelProbe {
                        x: ms.pt.x,
                        y: ms.pt.y,
                    });
                }
            }
            WM_LBUTTONUP => {
                LBTN_DOWN.store(false, Ordering::Relaxed);
                push(InputEvent::MouseUp { button: "left" });
            }
            WM_RBUTTONDOWN => push(InputEvent::MouseDown { button: "right" }),
            WM_RBUTTONUP => push(InputEvent::MouseUp { button: "right" }),
            WM_MBUTTONDOWN => push(InputEvent::MouseDown { button: "middle" }),
            WM_MBUTTONUP => push(InputEvent::MouseUp { button: "middle" }),
            WM_XBUTTONDOWN => push(InputEvent::MouseDown { button: "x1" }),
            WM_XBUTTONUP => push(InputEvent::MouseUp { button: "x1" }),
            // The notch delta lives in the high word of mouseData, not in the low
            // word the hooks use for X button ids.
            WM_MOUSEWHEEL | WM_MOUSEHWHEEL => push(InputEvent::MouseWheel {
                delta: (((ms.mouseData >> 16) & 0xffff) as u16) as i16 as i32,
                horizontal: wparam as u32 == WM_MOUSEHWHEEL,
            }),
            _ => {}
        }
    }

    CallNextHookEx(std::ptr::null_mut(), code, wparam, lparam)
}

/// Low-level hooks only fire while the thread that installed them pumps messages,
/// so this runs its own loop instead of relying on Tauri's event loop. Keeping the
/// callback free of IPC, locks and allocations is what holds it under
/// LowLevelHooksTimeout.
#[cfg(windows)]
fn hook_thread() {
    use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        DispatchMessageW, GetMessageW, PeekMessageW, SetWindowsHookExW, UnhookWindowsHookEx, MSG,
        PM_NOREMOVE, WH_KEYBOARD_LL, WH_MOUSE_LL,
    };

    refresh_virtual_screen();
    clear_held_keys();
    LBTN_DOWN.store(false, Ordering::Relaxed);

    unsafe {
        let mut init_msg: MSG = std::mem::zeroed();
        PeekMessageW(&mut init_msg, std::ptr::null_mut(), 0, 0, PM_NOREMOVE);

        let hmod = GetModuleHandleW(std::ptr::null());
        let kb_hook = SetWindowsHookExW(WH_KEYBOARD_LL, Some(keyboard_proc), hmod, 0);
        let ms_hook = SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_proc), hmod, 0);

        let mut msg: MSG = std::mem::zeroed();
        while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
            DispatchMessageW(&msg);
        }

        if !kb_hook.is_null() {
            UnhookWindowsHookEx(kb_hook);
        }
        if !ms_hook.is_null() {
            UnhookWindowsHookEx(ms_hook);
        }
    }
}

/// Left click outside the panel bounds hides it (the reference dismisses its menu the
/// same way). It hides instead of closing: destroying the WebView2 mid-gesture
/// churns focus/capture and aborts the pet window's modal drag loop, so a
/// press-then-drag on the pet while the panel is open would silently fail.
fn dismiss_panel_outside(app: &AppHandle, x: i32, y: i32) {
    use tauri::Manager;
    let Some(panel) = app.get_webview_window(crate::PANEL_LABEL) else {
        return;
    };
    if !panel.is_visible().unwrap_or(false) {
        return;
    }
    let (Ok(pos), Ok(size)) = (panel.outer_position(), panel.outer_size()) else {
        return;
    };
    if x < pos.x
        || x >= pos.x + size.width as i32
        || y < pos.y
        || y >= pos.y + size.height as i32
    {
        let _ = panel.hide();
    }
}

/// Pet window rect in physical pixels, for the window-relative half of the cursor report.
fn pet_rect(app: &AppHandle) -> Option<(i32, i32, f32, f32)> {
    use tauri::Manager;
    let win = app.get_webview_window("main")?;
    let pos = win.outer_position().ok()?;
    let size = win.outer_size().ok()?;
    if size.width < 1 || size.height < 1 {
        return None;
    }
    Some((pos.x, pos.y, size.width as f32, size.height as f32))
}

/// Cursor in physical screen pixels, for the ticks that have no move event behind them.
fn cursor_pos() -> Option<(i32, i32)> {
    #[cfg(windows)]
    {
        use windows_sys::Win32::Foundation::POINT;
        use windows_sys::Win32::UI::WindowsAndMessaging::GetCursorPos;
        let mut p = POINT { x: 0, y: 0 };
        (unsafe { GetCursorPos(&mut p) } != 0).then_some((p.x, p.y))
    }
    #[cfg(not(windows))]
    {
        None
    }
}

/// Is this window-normalised point on the pet? The input is deliberately unclamped, since outside
/// the window has to count as outside the silhouette.
fn over_pet(rx: f32, ry: f32) -> bool {
    if let Ok(guard) = AGENT_BUBBLE.lock() {
        if let Some([x0, y0, x1, y1]) = *guard {
            if rx >= x0 && rx <= x1 && ry >= y0 && ry <= y1 {
                return true;
            }
        }
    }
    let (cx, cy, erx, ery) = CAT_E;
    let dx = (rx - cx) / erx;
    let dy = (ry - cy) / ery;
    if dx * dx + dy * dy <= 1.0 {
        return true;
    }
    let in_rect = |(l, t, r, b): (f32, f32, f32, f32)| rx >= l && rx <= r && ry >= t && ry <= b;
    in_rect(TAIL_R) || in_rect(DESK_R)
}

#[inline]
fn should_ignore(over: bool) -> bool {
    if LOCKED.load(Ordering::Relaxed) {
        return true;
    }
    if TOAST_OVERRIDE.load(Ordering::Relaxed) {
        return false;
    }
    // The window stays capturable while the button is held, or a drag that
    // crosses out of the silhouette turns the window transparent underneath itself and dies.
    if LBTN_DOWN.load(Ordering::Relaxed) {
        return false;
    }
    !over
}

/// Push a verdict to the OS on its edges only: this call toggles a real window style, and doing it
/// per cursor event would churn it.
fn apply_capture(app: &AppHandle, ignore: bool) {
    let want = if ignore { 1 } else { 0 };
    if CAPTURE.load(Ordering::Relaxed) == want {
        return;
    }
    CAPTURE.store(want, Ordering::Relaxed);
    use tauri::Manager;
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.set_ignore_cursor_events(ignore);
    }
}

/// Verdict from a fresh cursor read, for everything not driven by a move event. With no cursor
/// report available, stay capturable so the pet can never become impossible to grab.
fn resync_capture(app: &AppHandle) {
    // Re-assert even if the verdict is unchanged: DWM, wallpaper engines and Show-Desktop have been
    // observed clearing WS_EX_TRANSPARENT behind us, which we self-heal the same way.
    CAPTURE.store(-1, Ordering::Relaxed);
    if LOCKED.load(Ordering::Relaxed) {
        apply_capture(app, true);
        return;
    }
    if TOAST_OVERRIDE.load(Ordering::Relaxed) {
        apply_capture(app, false);
        return;
    }
    let over = match (cursor_pos(), pet_rect(app)) {
        (Some((x, y)), Some((left, top, w, h))) => {
            over_pet((x - left) as f32 / w, (y - top) as f32 / h)
        }
        _ => true,
    };
    apply_capture(app, should_ignore(over));
}

fn dispatcher_thread(app: AppHandle, rx: std::sync::mpsc::Receiver<InputEvent>) {
    let mut rect: Option<(i32, i32, f32, f32)> = None;
    let mut rect_at = Instant::now();
    loop {
        let mut ev = match rx.recv_timeout(IDLE_TICK) {
            Ok(ev) => ev,
            Err(RecvTimeoutError::Timeout) => {
                // Whatever rect the moves were using is at least a tick old now.
                rect = None;
                resync_capture(&app);
                continue;
            }
            Err(RecvTimeoutError::Disconnected) => break,
        };
        if let InputEvent::PanelProbe { x, y } = &ev {
            dismiss_panel_outside(&app, *x, *y);
            continue;
        }
        if let InputEvent::MouseMove {
            x,
            y,
            rx: rel_x,
            ry: rel_y,
            ..
        } = &mut ev
        {
            // Dragging the pet moves the window under the cursor, so the cache stays short.
            if rect.is_none() || rect_at.elapsed() >= Duration::from_millis(120) {
                rect = pet_rect(&app).or(rect);
                rect_at = Instant::now();
            }
            if let Some((left, top, w, h)) = rect {
                *rel_x = (*x - left) as f32 / w;
                *rel_y = (*y - top) as f32 / h;
                apply_capture(&app, should_ignore(over_pet(*rel_x, *rel_y)));
            }
            if PAUSED.load(Ordering::Relaxed) {
                // The capture verdict is all this event was for; a frozen pet still gets no input.
                continue;
            }
        }
        let _ = app.emit_to("main", "pet-input", &ev);
    }
}

pub fn start(app: AppHandle) {
    let (tx, rx) = sync_channel(CHANNEL_CAP);
    if SENDER.set(tx).is_err() {
        return;
    }

    #[cfg(windows)]
    std::thread::Builder::new()
        .name("pet-hook".into())
        .spawn(hook_thread)
        .ok();

    std::thread::spawn(move || dispatcher_thread(app, rx));
}

pub fn set_paused(paused: bool) {
    PAUSED.store(paused, Ordering::Relaxed);
    #[cfg(windows)]
    clear_held_keys();
}

/// `clickThrough` on pins the whole window transparent; off hands the decision to the silhouette so
/// the desktop behind the pet stays reachable. Applied straight away, since the cursor may well not
/// move again for a while after the toggle.
pub fn set_click_through_lock(app: &AppHandle, locked: bool) {
    LOCKED.store(locked, Ordering::Relaxed);
    resync_capture(app);
}

/// Force the window capturable (or restore the silhouette rule) when an update
/// toast opens/closes, so its buttons are not swallowed by click-through.
pub fn set_capture_override(app: &AppHandle, active: bool) {
    TOAST_OVERRIDE.store(active, Ordering::Relaxed);
    resync_capture(app);
}

/// Keep the AI bubble clickable while it is visible; `None` hands the area back
/// to the silhouette rule once the bubble is gone.
pub fn set_agent_bubble_rect(app: &AppHandle, rect: Option<[f32; 4]>) {
    if let Ok(mut guard) = AGENT_BUBBLE.lock() {
        *guard = rect;
    }
    resync_capture(app);
}
