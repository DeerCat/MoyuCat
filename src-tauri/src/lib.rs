// Keep the library name aligned with the MoyuCat display name.
#![allow(non_snake_case)]

mod agent;
mod hook;
mod hook_config;
mod input;
mod mcp;
mod single_instance;
mod mcp_http;
mod shortcut;
mod updater;

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use tauri::image::Image;
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};

/// Design-space window size in logical pixels. The canvas draws into this box and
/// `scale` only changes the window size, so the artwork never needs rescaling.
const BASE_W: f64 = 420.0;
const BASE_H: f64 = 440.0;
const TASKBAR_MARGIN_LOGICAL: f64 = 46.0;
const SCALE_MIN: f64 = 0.30;
const SCALE_MAX: f64 = 1.60;
const PANEL_LABEL: &str = "panel";
const PANEL_W: f64 = 298.0;
const PANEL_H_MIN: f64 = 360.0;
const PANEL_H_MAX: f64 = 608.0;
/// WebView2 requires every webview sharing a user data folder to run with identical
/// browser arguments (WebView2Feedback#2323); the main window sets these in
/// tauri.conf.json, so the panel must repeat them verbatim or its environment
/// creation fails and the window flashes out of existence.
const BROWSER_ARGS: &str = "--autoplay-policy=no-user-gesture-required --disable-background-networking --disable-gpu-shader-disk-cache --disable-features=Translate,BackForwardCache,MediaRouter,OptimizationHints --renderer-process-limit=1 --disk-cache-size=1048576 --js-flags=\"--max-old-space-size=40\"";

/// Which way the desk set points. `Cat` is the seated-cat view (board rotated 180°,
/// mouse screen-left); `Viewer` rotates the whole set back about the board centre.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum Facing {
    #[default]
    Cat,
    Viewer,
}

/// The `eyeGazeMode`: `Screen` keeps a screen-centred
/// basis and fades into direct eye contact as the cursor nears the pet, `Window` always looks
/// straight at the cursor.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum GazeMode {
    #[default]
    Screen,
    Window,
}

/// Which coat the cat wears. Unit variants so the settings file carries a readable string; the
/// names must match `SKINS` in engine.ts, which is the only place the drawing lives.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum Skin {
    #[default]
    Black,
    Cow,
    /// 黑底，额头正中一颗白色四芒星。
    Star,
    /// 奶油白，唯一自带深色剪影墨的花色。
    White,
}

/// The adjustable face of one accessory: the only four numbers any decoration exposes.
#[derive(Serialize, Deserialize, Clone, Copy, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Mount {
    pub dx: f64,
    pub dy: f64,
    pub scale: f64,
    pub tilt: f64,
}

/// Which accessory occupies which anchor slot, plus the Mount and occlusion overrides. Every map
/// stays sparse: an absent entry means "use what the decoration's own file ships", so this block only
/// ever carries what the user actually changed.
#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Decorations {
    pub equipped: HashMap<String, String>,
    pub mounts: HashMap<String, Mount>,
    /// `false` paints the piece under the whole cat; a missing key keeps its authored layer.
    pub occlude: HashMap<String, bool>,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub skin: Skin,
    pub scale: f64,
    pub opacity: f64,
    pub always_on_top: bool,
    pub click_through: bool,
    pub paused: bool,
    /// Keyboard board tilt in degrees, 0 (flat) or 3.4 (the angled rest pose).
    pub kb_tilt: f64,
    /// Board and mouse together, facing the cat or the viewer.
    pub kb_facing: Facing,
    /// Which cursor basis the eyes follow.
    pub eye_gaze_mode: GazeMode,
    /// Spawn-time effects: the typed-key bubbles and the LMB/RMB/MMB badges.
    pub key_bubbles: bool,
    pub click_bubbles: bool,
    /// Anchor slots and Mount overrides. Empty by default: the pet wears what the registry ships.
    pub decorations: Decorations,
    /// Allows AI clients to call the local MCP status tool.
    #[serde(default = "default_mcp_enabled")]
    pub mcp_enabled: bool,
  /// Physical bottom-left origin of the pet window. -1 means "place at the
  /// bottom-right corner of the primary monitor on next start".
  pub x: i32,
  pub y: i32,
}

fn default_mcp_enabled() -> bool {
    true
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            skin: Skin::Black,
            scale: 0.65,
            opacity: 1.0,
            always_on_top: true,
            click_through: false,
            paused: false,
            kb_tilt: 0.0,
            kb_facing: Facing::Cat,
            eye_gaze_mode: GazeMode::Screen,
            key_bubbles: true,
            click_bubbles: true,
            decorations: Decorations::default(),
            mcp_enabled: true,
            x: -1,
            y: -1,
        }
    }
}

pub struct AppState {
    settings: Mutex<Settings>,
    panel_creating: Arc<AtomicBool>,
}

/// Releases the creation flag on every exit path, including an early `return`
/// when the builder fails, so the panel is never locked out for good.
struct CreatingGuard(Arc<AtomicBool>);

impl Drop for CreatingGuard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

fn settings_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|dir| dir.join("settings.json"))
}

fn load_settings(app: &AppHandle) -> Settings {
    settings_path(app)
        .and_then(|path| fs::read_to_string(path).ok())
        .and_then(|raw| serde_json::from_str::<Settings>(&raw).ok())
        .unwrap_or_default()
}

/// Unique temp file then rename, so a crash mid-write cannot leave a truncated
/// settings.json behind.
fn write_settings(app: &AppHandle, settings: &Settings) {
    let Some(path) = settings_path(app) else {
        return;
    };
    if let Some(dir) = path.parent() {
        let _ = fs::create_dir_all(dir);
    }
    let raw = serde_json::to_string_pretty(settings).unwrap_or_default();
    let tmp = path.with_extension(format!("json.{}.tmp", std::process::id()));
    if fs::write(&tmp, raw).is_ok() {
        let _ = fs::rename(&tmp, &path);
    } else {
        let _ = fs::remove_file(&tmp);
    }
}

fn current(app: &AppHandle) -> Settings {
    app.state::<AppState>().settings.lock().unwrap().clone()
}

/// Bottom-right of the primary work area, pulled in by a small margin so the cat
/// does not sit under the taskbar or off the edge.
fn home_position(app: &AppHandle) -> (i32, i32) {
    let Some(win) = app.get_webview_window("main") else {
        return (0, 0);
    };
    let sf = win.scale_factor().unwrap_or(1.0).max(0.5);
    let w = (BASE_W * current(app).scale * sf) as i32;
    let h = (BASE_H * current(app).scale * sf) as i32;
    let monitor = win
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| win.primary_monitor().ok().flatten());
    match monitor {
        Some(mon) => {
            let p = mon.position();
            let size = mon.size();
            let margin = (TASKBAR_MARGIN_LOGICAL * sf) as i32;
            (
                p.x + size.width as i32 - w - (16.0 * sf) as i32,
                (p.y + size.height as i32 - h - margin).max(p.y),
            )
        }
        None => (0, 0),
    }
}

/// The panel's range input bounds scale to 0.30..1.60, but settings.json is
/// user-editable and a NaN there would reach `set_size` as garbage, so every
/// value that sizes the window passes through here first.
fn clamped_scale(v: f64) -> f64 {
    if v.is_finite() {
        v.clamp(SCALE_MIN, SCALE_MAX)
    } else {
        0.65
    }
}

fn apply_window_flags(app: &AppHandle, s: &Settings) {
    let Some(win) = app.get_webview_window("main") else {
        return;
    };
    let _ = win.set_always_on_top(s.always_on_top);
    let _ = win.set_size(LogicalSize::new(
        BASE_W * clamped_scale(s.scale),
        BASE_H * clamped_scale(s.scale),
    ));
    // After the resize: the resync reads the window rect, so it has to see the new one.
    input::set_click_through_lock(app, s.click_through);
    if let Some(panel) = app.get_webview_window(PANEL_LABEL) {
        let _ = panel.set_always_on_top(s.always_on_top);
    }
}

fn apply_settings(app: &AppHandle, settings: Settings) {
    // Store first: the cursor polling thread reads this lock every tick, so it must see the new
    // flags before the emit lands. `Settings` lost `Copy` when the decoration maps arrived.
    *app.state::<AppState>().settings.lock().unwrap() = settings.clone();
    input::set_paused(settings.paused);
    apply_window_flags(app, &settings);
    write_settings(app, &settings);
    let _ = app.emit_to("main", "pet-settings", &settings);
}

fn panel_height(app: &AppHandle) -> f64 {
    let Some(win) = app.get_webview_window("main") else {
        return PANEL_H_MAX;
    };
    let sf = win.scale_factor().unwrap_or(1.0).max(0.5);
    let work_h = match win
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| win.primary_monitor().ok().flatten())
    {
        Some(mon) => mon.size().height as f64 - (TASKBAR_MARGIN_LOGICAL * sf).round(),
        None => 1030.0 * sf,
    };
    ((work_h / sf) - 24.0).clamp(PANEL_H_MIN, PANEL_H_MAX)
}

fn panel_position(app: &AppHandle, panel_h: f64) -> (i32, i32) {
    const GAP_LOGICAL: f64 = 10.0;
    const PAD_LOGICAL: f64 = 10.0;
    let Some(win) = app.get_webview_window("main") else {
        return (0, 0);
    };
    let sf = win.scale_factor().unwrap_or(1.0).max(0.5);
    let (px, py, pw, ph) = match (win.outer_position(), win.outer_size()) {
        (Ok(p), Ok(s)) => (p.x, p.y, s.width as i32, s.height as i32),
        _ => return (0, 0),
    };
    let (wx, wy, ww, wh) = match win
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| win.primary_monitor().ok().flatten())
    {
        Some(mon) => {
            let mp = mon.position();
            let ms = mon.size();
            let taskbar = (TASKBAR_MARGIN_LOGICAL * sf).round() as i32;
            (
                mp.x,
                mp.y,
                ms.width as i32,
                (ms.height as i32 - taskbar).max(320),
            )
        }
        None => (
            0,
            0,
            (1920.0 * sf).round() as i32,
            (1030.0 * sf).round() as i32,
        ),
    };
    let mw = (PANEL_W * sf).round() as i32;
    let mh = (panel_h * sf).round() as i32;
    let gap = (GAP_LOGICAL * sf).round() as i32;
    let pad = (PAD_LOGICAL * sf).round() as i32;
    let min_x = wx + pad;
    let max_x = (wx + ww - mw - pad).max(min_x);
    let min_y = wy + pad;
    let max_y = (wy + wh - mh - pad).max(min_y);

    let space_left = (px - gap) - min_x;
    let space_right = (wx + ww - pad) - (px + pw + gap);
    if space_left >= mw {
        let mx = px - mw - gap;
        let my = (py + ph - mh).clamp(min_y, max_y);
        return (mx.clamp(min_x, max_x), my);
    }
    if space_right >= mw {
        let mx = px + pw + gap;
        let my = (py + ph - mh).clamp(min_y, max_y);
        return (mx.clamp(min_x, max_x), my);
    }
    let space_above = (py - gap) - min_y;
    if space_above >= mh {
        let mx = (px + (pw - mw) / 2).clamp(min_x, max_x);
        let my = (py - mh - gap).clamp(min_y, max_y);
        return (mx, my);
    }
    let mx = if space_left >= space_right { min_x } else { max_x };
    let my = (py + ph - mh).clamp(min_y, max_y);
    (mx, my)
}

async fn open_panel(app: &AppHandle) {
    let h = panel_height(app);
    if let Some(existing) = app.get_webview_window(PANEL_LABEL) {
        // The pet may have moved, and the panel may have ended up on another
        // monitor, since the last open; re-size then re-place beside the pet.
        let (mx, my) = panel_position(app, h);
        let _ = existing.set_size(LogicalSize::new(PANEL_W, h));
        let _ = existing.set_position(PhysicalPosition::new(mx, my));
        let _ = existing.unminimize();
        let _ = existing.show();
        let _ = existing.set_focus();
        return;
    }

    let flag = app.state::<AppState>().panel_creating.clone();
    if flag
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return;
    }
    let _guard = CreatingGuard(flag);

    // Another call may have finished building between the check above and the flag.
    if let Some(existing) = app.get_webview_window(PANEL_LABEL) {
        let (mx, my) = panel_position(app, h);
        let _ = existing.set_position(PhysicalPosition::new(mx, my));
        let _ = existing.show();
        let _ = existing.set_focus();
        return;
    }

    let s = current(app);
    let Ok(panel) = WebviewWindowBuilder::new(
        app,
        PANEL_LABEL,
        WebviewUrl::App("panel.html".into()),
    )
    .title("MoyuCat 设置")
    .inner_size(PANEL_W, h)
    .resizable(false)
    .decorations(false)
    .always_on_top(s.always_on_top)
    .skip_taskbar(true)
    .visible(false)
    .additional_browser_args(BROWSER_ARGS)
    .build() else {
        return;
    };

    let (mx, my) = panel_position(app, h);
    let _ = panel.set_position(PhysicalPosition::new(mx, my));
    let _ = panel.show();
    let _ = panel.set_focus();
}

#[tauri::command]
fn get_settings(state: tauri::State<AppState>) -> Settings {
    state.settings.lock().unwrap().clone()
}

#[tauri::command]
fn set_settings(app: AppHandle, settings: Settings) {
    let prev = current(&app);
    let mut s = settings;
    s.scale = clamped_scale(s.scale);
    // Position is owned by save_position/go_home/anchor_resize, never by the
    // panel's payload copy, which is stale by the time a checkbox commits.
    s.x = prev.x;
    s.y = prev.y;
    if (s.scale - prev.scale).abs() > f64::EPSILON {
        if let Some((nx, ny)) = anchor_resize(&app, s.scale) {
            s.x = nx;
            s.y = ny;
        }
    }
    apply_settings(&app, s);
}

/// Resizes the main window keeping its bottom-right corner fixed so the pet grows in place instead of
/// drifting down-right, and returns the anchored spot for persistence.
fn anchor_resize(app: &AppHandle, scale: f64) -> Option<(i32, i32)> {
    let win = app.get_webview_window("main")?;
    let pos = win.outer_position().ok()?;
    let old_size = win.outer_size().ok()?;
    let _ = win.set_size(LogicalSize::new(BASE_W * scale, BASE_H * scale));
    let new_size = win.outer_size().ok()?;
    if new_size == old_size {
        return None;
    }
    let nx = pos.x + old_size.width as i32 - new_size.width as i32;
    let ny = pos.y + old_size.height as i32 - new_size.height as i32;
    let _ = win.set_position(PhysicalPosition::new(nx, ny));
    Some((nx, ny))
}

/// Panel slider drag: forward scale/opacity to the pet window for a live local
/// preview. Nothing is persisted and the native window is not resized.
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct PreviewPayload {
    skin: Skin,
    scale: f64,
    opacity: f64,
    kb_tilt: f64,
    kb_facing: Facing,
    decorations: Decorations,
}

#[tauri::command]
fn preview_settings(
    app: AppHandle,
    skin: Skin,
    scale: f64,
    opacity: f64,
    kb_tilt: f64,
    kb_facing: Facing,
    decorations: Decorations,
) {
    let _ = app.emit_to(
        "main",
        "pet-preview",
        PreviewPayload {
            skin,
            scale: clamped_scale(scale),
            opacity,
            kb_tilt,
            kb_facing,
            decorations,
        },
    );
}

/// Called by the renderer when a drag ends, so the pet is where the user left it
/// after the next start.
#[tauri::command]
fn save_position(app: AppHandle, window: WebviewWindow) {
    let Ok(pos) = window.outer_position() else {
        return;
    };
    let mut s = current(&app);
    if s.x != pos.x || s.y != pos.y {
        s.x = pos.x;
        s.y = pos.y;
        *app.state::<AppState>().settings.lock().unwrap() = s.clone();
        write_settings(&app, &s);
    }
}

#[tauri::command]
async fn show_panel(app: AppHandle) {
    open_panel(&app).await;
}

/// Place the pet at its home corner and make sure it is visible. Shared by the
/// panel's `go_home` command and the single-instance wake signal.
fn reveal_pet(app: &AppHandle) {
    let mut s = current(app);
    let (x, y) = home_position(app);
    s.x = x;
    s.y = y;
    apply_settings(app, s);
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.set_position(PhysicalPosition::new(x, y));
        let _ = win.show();
    }
}

#[tauri::command]
fn go_home(app: AppHandle) {
    reveal_pet(&app);
}

#[tauri::command]
fn quit(app: AppHandle) {
    app.exit(0);
}

// ------------------------------------------------------------------ 自动更新

#[tauri::command]
async fn create_desktop_shortcut() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(shortcut::create_desktop_shortcut)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn check_for_update() -> Result<updater::UpdateInfo, String> {
    tauri::async_runtime::spawn_blocking(updater::check_latest_update)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn install_update(app: AppHandle, info: updater::UpdateInfo) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        updater::perform_update_install(&app, &info)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn get_cached_update_info() -> Option<updater::UpdateInfo> {
    updater::get_cached_update_info()
}

#[tauri::command]
fn get_current_version() -> String {
    updater::CURRENT_VERSION.to_string()
}

#[tauri::command]
fn open_release_page(url: String) -> Result<(), String> {
    updater::open_release_page(&url)
}

/// While an update toast is visible the whole window is made capturable so its
/// buttons can be clicked; the silhouette rule takes over again on hide.
#[tauri::command]
fn set_update_toast_visible(app: AppHandle, visible: bool) {
    input::set_capture_override(&app, visible);
}

/// 把 AI 气泡在窗口内的归一化矩形同步给输入层，让气泡区域的关闭按钮可以接收点击。
#[tauri::command]
fn set_agent_bubble_rect(app: AppHandle, rect: Option<[f32; 4]>) {
    input::set_agent_bubble_rect(&app, rect);
}

/// Forward an agent status from the panel or an in-process caller. The CLI path uses the TCP
/// bridge instead (so a second `MoyuCat.exe` never boots a whole app just to send one line).
#[tauri::command]
fn agent_event(app: AppHandle, event: agent::AgentEvent) {
    agent::emit(&app, &event);
}

/// CLI entry point used by main.rs; kept in the lib so the bridge stays in one module.
pub fn send_agent_cli(json: &str) -> bool {
    agent::send_cli(json)
}

fn current_executable() -> String {
    std::env::current_exe()
        .map(|path| path.to_string_lossy().to_string())
        .unwrap_or_else(|_| "MoyuCat.exe".to_string())
}

#[tauri::command]
fn get_hook_configs() -> String {
    serde_json::to_string_pretty(&hook_config::all_configs(&current_executable())).unwrap_or_default()
}

fn agent_setup_prompt(executable: &str) -> String {
    let configs = serde_json::to_string_pretty(&hook_config::all_configs(executable))
        .unwrap_or_else(|_| "{}".to_string());
    format!(
        "{}\n\n【原生 Hooks 配置模板】\n\
         下面是按当前 MoyuCat 程序完整路径生成的模板。只识别并使用当前客户端对应的那一项，\
         将其 config 合并到 target_file；不要修改其他客户端，不要把全部模板写入同一个文件。\
         保留原有设置和同组其他处理器，每个 MoyuCat 处理器只保留一份。\n\n\
         ```json\n{}\n```\n\n\
         【配置后验收】\n\
         1. 重读修改后的配置，确认当前客户端的 MoyuCat Hooks 已合并且没有重复。\n\
         2. 重启客户端，执行一次实际任务，确认 thinking / working / done 等状态自动出现；\
         需要授权时确认显示 waiting，工具失败时确认显示 error。\n\
         3. Hooks 已覆盖自动同步时，不必每个工具调用都手动发送 MCP 状态。\
         若当前客户端没有可用的 Hooks 模板，明确说明限制，再使用 MCP 补充，不要假装自动同步已配置成功。",
        mcp::get_agent_prompt(),
        configs
    )
}

#[tauri::command]
fn get_agent_setup_prompt() -> String {
    agent_setup_prompt(&current_executable())
}

#[cfg(test)]
mod agent_setup_tests {
    use super::agent_setup_prompt;

    #[test]
    fn setup_prompt_contains_rules_templates_and_acceptance() {
        let prompt = agent_setup_prompt(r"C:\MoyuCat\MoyuCat.exe");
        assert!(prompt.contains("set_agent_status"));
        assert!(prompt.contains("MoyuCat.exe"));
        assert!(prompt.contains("--hook"));
        assert!(prompt.contains("只识别并使用当前客户端对应的那一项"));
        assert!(prompt.contains("【配置后验收】"));
        assert!(prompt.contains(r#""Qoder""#));
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run_mcp_stdio() {
    mcp::run_stdio();
}

pub fn run_hook_cli(args: &[String]) {
    hook::run_cli(args);
}

pub fn run() {
    // A second GUI launch must not build another pet: signal the running one
    // and return before any Tauri window or tray icon is created.
    if !single_instance::acquire() {
        single_instance::signal_existing();
        return;
    }

    tauri::Builder::default()
        .manage(AppState {
            settings: Mutex::new(Settings::default()),
            panel_creating: Arc::new(AtomicBool::new(false)),
        })
        .on_window_event(|window, event| {
            // Popup semantics: losing focus to any focusable window (other apps,
            // desktop, taskbar) hides the panel. Clicks on the pet itself cannot
            // blur it since the pet never takes focus — the input hook's
            // PanelProbe covers those.
            if let WindowEvent::Focused(false) = event {
                if window.label() == PANEL_LABEL {
                    let _ = window.hide();
                }
            }
        })
        .setup(|app| {
            let handle = app.handle().clone();
            let mut settings = load_settings(&handle);
            // Normalize once at the boundary so every later `current()` reader
            // (home_position, panel placement, the renderer payload) sees the
            // same scale that sizes the window.
            settings.scale = clamped_scale(settings.scale);
            *handle.state::<AppState>().settings.lock().unwrap() = settings.clone();

            if let Some(win) = handle.get_webview_window("main") {
                // Never steals foreground, so clicking the cat does not
                // interrupt whatever the user is working in.
                let _ = win.set_focusable(false);
                apply_window_flags(&handle, &settings);
                let (x, y) = if settings.x >= 0 && settings.y >= 0 {
                    (settings.x, settings.y)
                } else {
                    home_position(&handle)
                };
                let _ = win.set_position(PhysicalPosition::new(x, y));
            }

            input::start(handle.clone());

            // A second launch signals us to surface the pet; hop to the main
            // thread before touching windows (Tauri requires it).
            {
                let wake_handle = handle.clone();
                single_instance::start_wake_listener(move || {
                    let app = wake_handle.clone();
                    let value = app.clone();
                    let _ = app.run_on_main_thread(move || reveal_pet(&value));
                });
            }

            // AI client bridge: loopback TCP, one JSON line per status event. Bind may fail if
            // another MoyuCat instance owns the port; that instance is the one serving, so this
            // is a benign no-op rather than a startup error.
            let agent_app = handle.clone();
            std::thread::spawn(move || {
                let _ = agent::serve(agent_app);
            });
            // Stateless HTTP MCP shares the same tool handler and TCP bridge. Like the bridge,
            // a second instance simply loses the port to the instance already serving it.
            std::thread::spawn(move || {
                let _ = mcp_http::serve();
            });

            // Self-update: quiet background poll (8s after launch, then ~30min ± jitter),
            // emits `moyu-update-status` only when a new version first shows up.
            updater::start_background_checker(handle.clone());

            // `tauri icon` emits no tray-specific asset, and Windows sizes the
            // tray at 32px, so the manifest's 32px icon is reused here.
            let icon = Image::from_bytes(include_bytes!("../icons/32x32.png"))?;
            TrayIconBuilder::with_id("tray")
                .icon(icon)
                .tooltip("MoyuCat")
                .on_tray_icon_event(|tray, event| {
                    // TrayIconEvent is #[non_exhaustive], so the catch-all arm
                    // is required rather than optional.
                    match event {
                        TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        } => {
                            let app = tray.app_handle().clone();
                            tauri::async_runtime::spawn(async move {
                                if let Some(win) = app.get_webview_window("main") {
                                    if win.is_visible().unwrap_or(false) {
                                        let _ = win.hide();
                                    } else {
                                        let _ = win.show();
                                    }
                                }
                            });
                        }
                        TrayIconEvent::Click {
                            button: MouseButton::Right,
                            button_state: MouseButtonState::Up,
                            ..
                        } => {
                            let app = tray.app_handle().clone();
                            tauri::async_runtime::spawn(async move {
                                open_panel(&app).await;
                            });
                        }
                        _ => {}
                    }
                })
                .build(&handle)?;

            let _ = handle.emit_to("main", "pet-settings", &settings);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_settings,
            mcp::get_mcp_config,
            mcp::get_http_mcp_config,
            mcp::get_agent_prompt,
            get_hook_configs,
            get_agent_setup_prompt,
            set_settings,
            preview_settings,
            save_position,
            show_panel,
            go_home,
            quit,
            agent_event,
            create_desktop_shortcut,
            check_for_update,
            install_update,
            get_cached_update_info,
            get_current_version,
            open_release_page,
            set_update_toast_visible,
            set_agent_bubble_rect
        ])
        .build(tauri::generate_context!())
        .expect("failed to build MoyuCat")
        .run(|_app, _event| {});
}
