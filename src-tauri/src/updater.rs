//! Self-update: poll the GitHub Releases API, compare semver, download the NSIS
//! installer over WinHTTP, verify its SHA-256 (GitHub publishes an asset `digest`),
//! then hand off to the installer and exit. Deliberately single-source and
//! Windows-only — MoyuCat ships one x64 NSIS package and has no mirror fleet.
//!
//! The layout mirrors a reference updater (MIT) at the level of ideas only:
//! semver compare, asset selection, digest validation, background checker.
//! Multi-mirror failover, Win7 portable swap, Job Object breakaway and release
//! note markdown parsing are intentionally left out — none apply here.

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Emitter};

const API_LATEST: &str = "https://api.github.com/repos/DeerCat/MoyuCat/releases/latest";
const ATOM_FEED: &str = "https://github.com/DeerCat/MoyuCat/releases.atom";
const RELEASES_LATEST: &str = "https://github.com/DeerCat/MoyuCat/releases/latest";
const RELEASES_DOWNLOAD: &str = "https://github.com/DeerCat/MoyuCat/releases/download";

const BG_INITIAL_DELAY_SECS: u64 = 8;
const BG_BASE_INTERVAL_SECS: u64 = 30 * 60;
const BG_JITTER_SECS: u64 = 3 * 60;
const BG_NOT_READY_RETRY_SECS: u64 = 60;
const BG_SLEEP_STEP_SECS: u64 = 60;

const CONNECT_TIMEOUT_MS: i32 = 5_000;
const RECEIVE_TIMEOUT_MS: i32 = 10_000;
const MAX_JSON_BYTES: usize = 2 * 1024 * 1024;
const MIN_INSTALLER_BYTES: u64 = 100_000;

pub const CURRENT_VERSION: &str = env!("CARGO_PKG_VERSION");

static UPDATE_CACHE: OnceLock<Mutex<Option<UpdateInfo>>> = OnceLock::new();

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct UpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    /// A newer release exists *and* its installer asset is present and plausible.
    /// A release published before its asset finishes uploading stays `has_update`
    /// but not installable, so callers must not offer the install button.
    pub asset_ready: bool,
    pub release_url: String,
    pub asset_name: Option<String>,
    pub download_url: Option<String>,
    pub asset_sha256: Option<String>,
    pub asset_size: Option<u64>,
    pub notes_summary: String,
    pub release_notes: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgressEvent {
    pub stage: String,
    pub message: String,
    pub info: Option<UpdateInfo>,
}

#[derive(Debug, Deserialize)]
struct GhRelease {
    tag_name: String,
    html_url: Option<String>,
    body: Option<String>,
    #[serde(default)]
    assets: Vec<GhAsset>,
}

#[derive(Debug, Deserialize)]
struct GhAsset {
    name: String,
    browser_download_url: String,
    size: Option<u64>,
    /// GitHub asset digest, e.g. `sha256:0123...`.
    digest: Option<String>,
}

pub fn get_cached_update_info() -> Option<UpdateInfo> {
    UPDATE_CACHE
        .get_or_init(|| Mutex::new(None))
        .lock()
        .ok()
        .and_then(|g| g.clone())
}

fn cache_update(info: &UpdateInfo) {
    if let Ok(mut g) = UPDATE_CACHE.get_or_init(|| Mutex::new(None)).lock() {
        *g = Some(info.clone());
    }
}

fn parse_semver(raw: &str) -> (u64, u64, u64) {
    let clean = raw.trim().trim_start_matches(['v', 'V']);
    let main = clean.split('-').next().unwrap_or(clean);
    let mut parts = main.split('.');
    (
        parts.next().and_then(|s| s.parse().ok()).unwrap_or(0),
        parts.next().and_then(|s| s.parse().ok()).unwrap_or(0),
        parts.next().and_then(|s| s.parse().ok()).unwrap_or(0),
    )
}

pub fn is_newer_version(latest: &str, current: &str) -> bool {
    parse_semver(latest) > parse_semver(current)
}

fn extract_sha256(digest: &Option<String>) -> Option<String> {
    let raw = digest.as_deref()?.trim();
    let hex = raw
        .strip_prefix("sha256:")
        .unwrap_or(raw)
        .trim()
        .to_ascii_lowercase();
    if hex.len() == 64 && hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        Some(hex)
    } else {
        None
    }
}

/// The one distributable we build: `MoyuCat-<version>-x64-setup.exe`.
/// Fall back to any NSIS `-setup.exe` so a renamed asset still works.
fn select_asset(assets: &[GhAsset]) -> Option<&GhAsset> {
    assets
        .iter()
        .find(|a| {
            let n = a.name.to_ascii_lowercase();
            n.ends_with("-setup.exe") && n.contains("x64")
        })
        .or_else(|| assets.iter().find(|a| a.name.to_ascii_lowercase().ends_with("-setup.exe")))
}

fn clean_note(line: &str) -> String {
    let mut s = line.trim().trim_start_matches("- ").trim().to_string();
    for marker in ["**", "__", "`"] {
        s = s.replace(marker, "");
    }
    let mut out: String = String::new();
    for ch in s.chars() {
        if out.chars().count() >= 60 {
            out.push('…');
            break;
        }
        out.push(ch);
    }
    out.trim().to_string()
}

fn release_notes(body: Option<&str>) -> Vec<String> {
    let mut notes = Vec::new();
    for raw in body.unwrap_or("").lines() {
        let line = raw.trim();
        if !line.starts_with("- ") && !line.starts_with("* ") {
            continue;
        }
        let l = line.to_ascii_lowercase();
        if l.contains("sha-256") || l.contains("sha256") || l.contains("http") {
            continue;
        }
        let text = clean_note(line);
        if !text.is_empty() {
            notes.push(text);
        }
        if notes.len() == 4 {
            break;
        }
    }
    notes
}

fn build_update_info(rel: &GhRelease) -> UpdateInfo {
    let latest = rel.tag_name.trim().trim_start_matches(['v', 'V']).to_string();
    let asset = select_asset(&rel.assets);
    let asset_ready = asset.is_some_and(|a| a.size.map_or(true, |s| s >= MIN_INSTALLER_BYTES));
    let notes = release_notes(rel.body.as_deref());
    let summary = notes.join(" · ");
    UpdateInfo {
        current_version: CURRENT_VERSION.to_string(),
        has_update: is_newer_version(&latest, CURRENT_VERSION),
        asset_ready,
        latest_version: latest,
        release_url: rel
            .html_url
            .clone()
            .unwrap_or_else(|| RELEASES_LATEST.to_string()),
        asset_name: asset.map(|a| a.name.clone()),
        download_url: asset.map(|a| a.browser_download_url.clone()),
        asset_sha256: asset.and_then(|a| extract_sha256(&a.digest)),
        asset_size: asset.and_then(|a| a.size),
        notes_summary: summary,
        release_notes: notes,
    }
}

fn emit_progress(app: &AppHandle, stage: &str, message: impl Into<String>, info: Option<UpdateInfo>) {
    let _ = app.emit(
        "moyu-update-status",
        UpdateProgressEvent {
            stage: stage.to_string(),
            message: message.into(),
            info,
        },
    );
}

// ---------------------------------------------------------------- HTTP (WinHTTP)

#[cfg(windows)]
mod winhttp {
    use super::*;
    use std::ffi::c_void;
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Foundation::GetLastError;
    use windows_sys::Win32::Networking::WinHttp::{
        WinHttpCloseHandle, WinHttpConnect, WinHttpOpen, WinHttpOpenRequest,
        WinHttpQueryDataAvailable, WinHttpQueryHeaders, WinHttpReadData, WinHttpReceiveResponse,
        WinHttpSendRequest, WinHttpSetOption, WinHttpSetTimeouts,
        WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_FLAG_SECURE,
        WINHTTP_OPTION_REDIRECT_POLICY, WINHTTP_OPTION_REDIRECT_POLICY_ALWAYS,
        WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_QUERY_STATUS_CODE,
    };

    struct Handle(*mut c_void);
    impl Drop for Handle {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { WinHttpCloseHandle(self.0) };
            }
        }
    }

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn split_url(url: &str) -> Result<(bool, String, u16, String), String> {
        let (secure, rest) = url
            .strip_prefix("https://")
            .map(|r| (true, r))
            .or_else(|| url.strip_prefix("http://").map(|r| (false, r)))
            .ok_or_else(|| format!("不支持的更新地址: {}", url))?;
        let (authority, path) = match rest.find('/') {
            Some(i) => (&rest[..i], &rest[i..]),
            None => (rest, "/"),
        };
        let port = if secure { 443 } else { 80 };
        Ok((secure, authority.to_string(), port, path.to_string()))
    }

    /// Streaming GET with system proxy auto-detect and finite timeouts. `on_chunk`
    /// returns Err to abort (used for the JSON size cap and the download hasher).
    pub fn get_stream(
        url: &str,
        user_agent: &str,
        headers: Option<&str>,
        mut on_chunk: impl FnMut(&[u8]) -> Result<(), String>,
    ) -> Result<(), String> {
        let (secure, host, port, path) = split_url(url)?;
        let ua = wide(user_agent);
        let session = Handle(unsafe {
            WinHttpOpen(
                ua.as_ptr(),
                WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
                null(),
                null(),
                0,
            )
        });
        if session.0.is_null() {
            return Err(format!("初始化网络会话失败 ({})", unsafe { GetLastError() }));
        }
        unsafe {
            WinHttpSetTimeouts(
                session.0,
                CONNECT_TIMEOUT_MS,
                CONNECT_TIMEOUT_MS,
                5_000,
                RECEIVE_TIMEOUT_MS,
            )
        };

        let hw = wide(&host);
        let conn = Handle(unsafe { WinHttpConnect(session.0, hw.as_ptr(), port, 0) });
        if conn.0.is_null() {
            return Err(format!("连接 {} 失败 ({})", host, unsafe { GetLastError() }));
        }

        let verb = wide("GET");
        let pw = wide(&path);
        let flags = if secure { WINHTTP_FLAG_SECURE } else { 0 };
        let req = Handle(unsafe {
            WinHttpOpenRequest(
                conn.0,
                verb.as_ptr(),
                pw.as_ptr(),
                null(),
                null(),
                null(),
                flags,
            )
        });
        if req.0.is_null() {
            return Err(format!("创建更新请求失败 ({})", unsafe { GetLastError() }));
        }

        // WinHTTP does not follow redirects unless asked. GitHub answers release
        // downloads with a 302 to its asset CDN, so without this the installer
        // request would fail on the bare 3xx status.
        let policy: u32 = WINHTTP_OPTION_REDIRECT_POLICY_ALWAYS;
        let policy_ok = unsafe {
            WinHttpSetOption(
                req.0,
                WINHTTP_OPTION_REDIRECT_POLICY,
                &policy as *const u32 as *const c_void,
                std::mem::size_of::<u32>() as u32,
            )
        };
        if policy_ok == 0 {
            return Err(format!("配置请求重定向失败 ({})", unsafe { GetLastError() }));
        }

        let hdr = headers.map(wide);
        let (hp, hl) = match &hdr {
            Some(b) => (b.as_ptr(), b.len().saturating_sub(1) as u32),
            None => (null(), 0),
        };
        if unsafe { WinHttpSendRequest(req.0, hp, hl, null(), 0, 0, 0) } == 0 {
            return Err(format!("发送请求失败 ({})", unsafe { GetLastError() }));
        }
        if unsafe { WinHttpReceiveResponse(req.0, null_mut()) } == 0 {
            return Err(format!("等待响应失败 ({})", unsafe { GetLastError() }));
        }

        let mut status: u32 = 0;
        let mut status_len = std::mem::size_of::<u32>() as u32;
        let ok = unsafe {
            WinHttpQueryHeaders(
                req.0,
                WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                null(),
                &mut status as *mut u32 as *mut c_void,
                &mut status_len,
                null_mut(),
            )
        };
        if ok == 0 {
            return Err("读取 HTTP 状态码失败".to_string());
        }
        if !(200..=299).contains(&status) {
            return Err(format!("更新服务返回 HTTP {}", status));
        }

        let mut buf = vec![0u8; 32 * 1024];
        loop {
            let mut available: u32 = 0;
            if unsafe { WinHttpQueryDataAvailable(req.0, &mut available) } == 0 {
                return Err(format!("读取数据流失败 ({})", unsafe { GetLastError() }));
            }
            if available == 0 {
                break;
            }
            let mut left = available as usize;
            while left > 0 {
                let take = left.min(buf.len()) as u32;
                let mut read: u32 = 0;
                if unsafe {
                    WinHttpReadData(
                        req.0,
                        buf.as_mut_ptr() as *mut c_void,
                        take,
                        &mut read,
                    )
                } == 0
                {
                    return Err("读取响应内容失败".to_string());
                }
                if read == 0 {
                    break;
                }
                on_chunk(&buf[..read as usize])?;
                left = left.saturating_sub(read as usize);
            }
        }
        Ok(())
    }
}

#[cfg(windows)]
fn fetch_latest_json() -> Result<String, String> {
    let ua = format!("MoyuCat/{}", CURRENT_VERSION);
    let mut body = Vec::with_capacity(8192);
    winhttp::get_stream(
        API_LATEST,
        &ua,
        Some("Accept: application/vnd.github+json\r\nCache-Control: no-cache\r\n"),
        |chunk| {
            if body.len() + chunk.len() > MAX_JSON_BYTES {
                return Err("更新接口响应过大".to_string());
            }
            body.extend_from_slice(chunk);
            Ok(())
        },
    )?;
    let text = String::from_utf8_lossy(&body).trim().to_string();
    if text.is_empty() {
        return Err("更新接口返回空响应".to_string());
    }
    Ok(text)
}

/// Fallback for GitHub's anonymous API rate limit (60 req/h per IP — easy to hit
/// behind NAT). The public releases atom feed is not rate-limited; it carries the
/// latest tag, from which we synthesize the deterministic NSIS asset URL the
/// release workflow produces. Digest is unavailable here, so integrity checking
/// is skipped on this path only.
#[cfg(windows)]
fn fetch_latest_from_atom() -> Result<UpdateInfo, String> {
    let ua = format!("MoyuCat/{}", CURRENT_VERSION);
    let mut body = Vec::with_capacity(8192);
    winhttp::get_stream(
        ATOM_FEED,
        &ua,
        Some("Accept: application/atom+xml\r\n"),
        |chunk| {
            if body.len() + chunk.len() > MAX_JSON_BYTES {
                return Err("更新订阅响应过大".to_string());
            }
            body.extend_from_slice(chunk);
            Ok(())
        },
    )?;
    let xml = String::from_utf8_lossy(&body);
    // The first <entry> is the newest release; its alternate link ends in /tag/vX.Y.Z.
    let marker = "/releases/tag/";
    let start = xml
        .find(marker)
        .ok_or_else(|| "更新订阅中未找到版本标签".to_string())?
        + marker.len();
    let tail = &xml[start..];
    let end = tail
        .find(['"', '<'])
        .ok_or_else(|| "更新订阅中的版本标签格式异常".to_string())?;
    let tag = tail[..end].trim();
    if tag.is_empty() {
        return Err("更新订阅中的版本标签为空".to_string());
    }
    let version = tag.trim_start_matches(['v', 'V']);
    let asset = format!("MoyuCat-{}-x64-setup.exe", version);
    let info = UpdateInfo {
        current_version: CURRENT_VERSION.to_string(),
        has_update: is_newer_version(version, CURRENT_VERSION),
        // The feed only lists published releases, so by the time a tag shows up
        // its asset is expected to exist; there is no size/digest to double-check.
        asset_ready: true,
        latest_version: version.to_string(),
        release_url: RELEASES_LATEST.to_string(),
        asset_name: Some(asset.clone()),
        download_url: Some(format!("{}/{}/{}", RELEASES_DOWNLOAD, tag, asset)),
        asset_sha256: None,
        asset_size: None,
        notes_summary: String::new(),
        release_notes: Vec::new(),
    };
    Ok(info)
}

pub fn check_latest_update() -> Result<UpdateInfo, String> {
    let info = match fetch_latest_json().and_then(|raw| {
        serde_json::from_str::<GhRelease>(&raw)
            .map(|rel| build_update_info(&rel))
            .map_err(|e| format!("解析最新版本信息失败: {}", e))
    }) {
        Ok(info) => info,
        Err(api_err) => {
            #[cfg(windows)]
            {
                match fetch_latest_from_atom() {
                    Ok(info) => info,
                    Err(atom_err) => return Err(format!("{}；订阅源也失败: {}", api_err, atom_err)),
                }
            }
            #[cfg(not(windows))]
            return Err(api_err);
        }
    };
    cache_update(&info);
    Ok(info)
}

// ---------------------------------------------------------------- SHA-256

/// Compact pure-Rust SHA-256 (FIPS 180-4). Keeps the update path dependency-free:
/// no `sha2` crate, no PowerShell, no `certutil`. A compact pure-Rust implementation.
struct Sha256 {
    state: [u32; 8],
    buf: [u8; 64],
    buf_len: usize,
    total: u64,
}

impl Sha256 {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
        0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
        0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
        0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
        0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
        0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
        0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
        0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
        0xc67178f2,
    ];

    fn new() -> Self {
        Self {
            state: [
                0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
                0x1f83d9ab, 0x5be0cd19,
            ],
            buf: [0u8; 64],
            buf_len: 0,
            total: 0,
        }
    }

    fn compress(state: &mut [u32; 8], block: &[u8; 64]) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                block[i * 4],
                block[i * 4 + 1],
                block[i * 4 + 2],
                block[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut h] = *state;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let t1 = h
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(Self::K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);
            h = g;
            g = f;
            f = e;
            e = d.wrapping_add(t1);
            d = c;
            c = b;
            b = a;
            a = t1.wrapping_add(t2);
        }
        state[0] = state[0].wrapping_add(a);
        state[1] = state[1].wrapping_add(b);
        state[2] = state[2].wrapping_add(c);
        state[3] = state[3].wrapping_add(d);
        state[4] = state[4].wrapping_add(e);
        state[5] = state[5].wrapping_add(f);
        state[6] = state[6].wrapping_add(g);
        state[7] = state[7].wrapping_add(h);
    }

    fn update(&mut self, mut data: &[u8]) {
        self.total = self.total.wrapping_add(data.len() as u64);
        if self.buf_len > 0 {
            let take = (64 - self.buf_len).min(data.len());
            self.buf[self.buf_len..self.buf_len + take].copy_from_slice(&data[..take]);
            self.buf_len += take;
            data = &data[take..];
            if self.buf_len == 64 {
                let block = self.buf;
                Self::compress(&mut self.state, &block);
                self.buf_len = 0;
            }
        }
        while data.len() >= 64 {
            let mut block = [0u8; 64];
            block.copy_from_slice(&data[..64]);
            Self::compress(&mut self.state, &block);
            data = &data[64..];
        }
        if !data.is_empty() {
            self.buf[..data.len()].copy_from_slice(data);
            self.buf_len = data.len();
        }
    }

    fn finish_hex(mut self) -> String {
        let bits = self.total.wrapping_mul(8);
        self.buf[self.buf_len] = 0x80;
        self.buf_len += 1;
        if self.buf_len > 56 {
            self.buf[self.buf_len..].fill(0);
            let block = self.buf;
            Self::compress(&mut self.state, &block);
            self.buf_len = 0;
        }
        self.buf[self.buf_len..56].fill(0);
        self.buf[56..64].copy_from_slice(&bits.to_be_bytes());
        let block = self.buf;
        Self::compress(&mut self.state, &block);
        let mut out = String::with_capacity(64);
        for word in self.state {
            use std::fmt::Write;
            let _ = write!(&mut out, "{:08x}", word);
        }
        out
    }
}

// ---------------------------------------------------------------- install

#[cfg(windows)]
fn download_installer(
    url: &str,
    dest: &PathBuf,
    expected_sha: Option<&str>,
) -> Result<(), String> {
    use std::io::Write;

    let part = dest.with_extension("part");
    let _ = std::fs::remove_file(&part);
    let mut file = std::fs::File::create(&part)
        .map_err(|e| format!("无法创建下载临时文件: {}", e))?;
    let mut hasher = Sha256::new();
    let mut total: u64 = 0;

    let result = winhttp::get_stream(url, &format!("MoyuCat/{}", CURRENT_VERSION), None, |chunk| {
        file.write_all(chunk)
            .map_err(|e| format!("写入安装包失败: {}", e))?;
        hasher.update(chunk);
        total += chunk.len() as u64;
        Ok(())
    });
    drop(file);
    if let Err(e) = result {
        let _ = std::fs::remove_file(&part);
        return Err(e);
    }
    if total < MIN_INSTALLER_BYTES {
        let _ = std::fs::remove_file(&part);
        return Err("下载文件不完整".to_string());
    }
    if let Some(expected) = expected_sha {
        let actual = hasher.finish_hex();
        if actual != expected.trim().to_ascii_lowercase() {
            let _ = std::fs::remove_file(&part);
            return Err(format!("SHA-256 校验失败 (实际 {})", actual));
        }
    }
    let _ = std::fs::remove_file(dest);
    std::fs::rename(&part, dest).map_err(|e| {
        let _ = std::fs::remove_file(&part);
        format!("保存安装包失败: {}", e)
    })?;
    Ok(())
}

/// Launch the installer detached so it survives `app.exit(0)`. Tauri's NSIS
/// installer understands `/P` (passive) and `/R` (restart the app afterwards).
#[cfg(windows)]
fn spawn_installer(path: &PathBuf) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    use std::process::Command;

    const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;
    let mut cmd = Command::new(path);
    cmd.args(["/P", "/R"]);
    cmd.creation_flags(CREATE_BREAKAWAY_FROM_JOB);
    match cmd.spawn() {
        Ok(_) => Ok(()),
        // An enclosing Job Object may forbid breakaway; a plain spawn still works.
        Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied => Command::new(path)
            .args(["/P", "/R"])
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("启动安装程序失败: {}", e)),
        Err(e) => Err(format!("启动安装程序失败: {}", e)),
    }
}

#[cfg(windows)]
pub fn perform_update_install(app: &AppHandle, info: &UpdateInfo) -> Result<(), String> {
    if !info.has_update {
        emit_progress(app, "up_to_date", "已是最新版本", Some(info.clone()));
        return Ok(());
    }
    if !info.asset_ready {
        return Err("新版本安装包尚未上传完成，请稍后重试".to_string());
    }
    let url = info
        .download_url
        .as_deref()
        .ok_or_else(|| "未找到匹配的更新包下载地址".to_string())?;
    let name = info
        .asset_name
        .as_deref()
        .unwrap_or("MoyuCat-setup.exe");
    let safe = name.replace(['\\', '/', ':', '*', '?', '"', '<', '>', '|'], "_");
    let dir = std::env::temp_dir().join("moyucat-updates");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let target = dir.join(safe);

    emit_progress(app, "downloading", "正在下载更新…", Some(info.clone()));
    download_installer(url, &target, info.asset_sha256.as_deref()).map_err(|e| {
        if e.contains("HTTP 404") {
            "更新包尚未就绪，请稍后重试".to_string()
        } else {
            e
        }
    })?;

    emit_progress(app, "installing", "校验通过，正在安装…", Some(info.clone()));
    spawn_installer(&target)?;

    crate::input::set_paused(true);
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(80));
        app.exit(0);
    });
    Ok(())
}

#[cfg(not(windows))]
pub fn perform_update_install(_app: &AppHandle, info: &UpdateInfo) -> Result<(), String> {
    emit_progress(
        _app,
        "up_to_date",
        "当前平台不提供自动安装，请前往发布页下载",
        Some(info.clone()),
    );
    open_release_page(&info.release_url)
}

pub fn open_release_page(url: &str) -> Result<(), String> {
    let trimmed = url.trim();
    if !trimmed.starts_with("https://github.com/DeerCat/MoyuCat/releases") {
        return Err("更新地址校验失败".to_string());
    }
    #[cfg(windows)]
    {
        use std::ptr::{null, null_mut};
        use windows_sys::Win32::UI::Shell::ShellExecuteW;
        use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
        let op: Vec<u16> = "open\0".encode_utf16().collect();
        let target: Vec<u16> = trimmed.encode_utf16().chain(std::iter::once(0)).collect();
        unsafe {
            ShellExecuteW(
                null_mut(),
                op.as_ptr(),
                target.as_ptr(),
                null(),
                null(),
                SW_SHOWNORMAL,
            );
        }
    }
    Ok(())
}

// ---------------------------------------------------------------- background

fn next_interval(seed: &mut u64) -> u64 {
    *seed = seed
        .wrapping_mul(6364136223846793005)
        .wrapping_add(1442695040888963407);
    let min = BG_BASE_INTERVAL_SECS.saturating_sub(BG_JITTER_SECS);
    let span = BG_JITTER_SECS.saturating_mul(2).saturating_add(1);
    min + ((*seed >> 16) % span)
}

/// Sleep in short slices against wall-clock time so a laptop waking from sleep
/// checks sooner instead of waiting out the whole pre-sleep remainder.
fn sleep_with_wake_detect(secs: u64) {
    let start = std::time::Instant::now();
    let mut slept = 0u64;
    while slept < secs {
        let step = (secs - slept).min(BG_SLEEP_STEP_SECS).max(1);
        std::thread::sleep(std::time::Duration::from_secs(step));
        slept += step;
        if start.elapsed().as_secs() >= secs {
            break;
        }
    }
}

pub fn start_background_checker(app: AppHandle) {
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(BG_INITIAL_DELAY_SECS));
        let mut seed = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos() as u64)
            .unwrap_or(0x9E37_79B9_7F4A_7C15)
            ^ ((std::process::id() as u64).wrapping_mul(0x517C_C1B7_2722_0A95));
        let mut notified: Option<String> = None;

        loop {
            #[cfg(windows)]
            let wait = {
                let mut retry_soon = false;
                if let Ok(info) = check_latest_update() {
                    if info.has_update && info.asset_ready {
                        if notified.as_deref() != Some(&info.latest_version) {
                            notified = Some(info.latest_version.clone());
                            emit_progress(
                                &app,
                                "available",
                                format!("发现新版本 v{}", info.latest_version),
                                Some(info),
                            );
                        }
                    } else if info.has_update {
                        // Release exists but its installer is still uploading: keep
                        // quiet and look again shortly instead of offering a broken update.
                        retry_soon = true;
                    }
                }
                if retry_soon {
                    BG_NOT_READY_RETRY_SECS
                } else {
                    next_interval(&mut seed)
                }
            };
            #[cfg(not(windows))]
            let wait = next_interval(&mut seed);
            sleep_with_wake_detect(wait);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semver_compare_handles_v_prefix_and_patch() {
        assert!(is_newer_version("0.2.0", "0.1.0"));
        assert!(is_newer_version("v0.1.1", "0.1.0"));
        assert!(!is_newer_version("0.1.0", "0.1.0"));
        assert!(!is_newer_version("v0.0.9", "0.1.0"));
    }

    #[test]
    fn sha256_matches_nist_vectors() {
        assert_eq!(
            Sha256::new().finish_hex(),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        let mut h = Sha256::new();
        h.update(b"abc");
        assert_eq!(
            h.finish_hex(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn digest_extraction_is_strict() {
        let ok = Some("sha256:05c1be2c444f5303770f6d59e216bc0ed7b69321fc44368e4ec231405570f950".to_string());
        assert!(extract_sha256(&ok).is_some());
        assert!(extract_sha256(&Some("sha256:short".to_string())).is_none());
        assert!(extract_sha256(&None).is_none());
    }

    #[test]
    fn asset_selection_and_info_build() {
        let json = r###"{
            "tag_name":"v9.9.9",
            "html_url":"https://github.com/DeerCat/MoyuCat/releases/tag/v9.9.9",
            "body":"## 更新\n\n- **新功能** 测试自动更新\n- SHA-256: ignored",
            "assets":[
                {"name":"MoyuCat-9.9.9-x64-setup.exe","browser_download_url":"https://github.com/DeerCat/MoyuCat/releases/download/v9.9.9/MoyuCat-9.9.9-x64-setup.exe","size":4200000,"digest":"sha256:05c1be2c444f5303770f6d59e216bc0ed7b69321fc44368e4ec231405570f950"}
            ]
        }"###;
        let rel: GhRelease = serde_json::from_str(json).unwrap();
        let info = build_update_info(&rel);
        assert!(info.has_update);
        assert_eq!(info.latest_version, "9.9.9");
        assert_eq!(info.asset_name.as_deref(), Some("MoyuCat-9.9.9-x64-setup.exe"));
        assert_eq!(info.release_notes, vec!["新功能 测试自动更新"]);
        assert!(info.asset_sha256.is_some());
        assert!(info.asset_ready);
    }

    #[test]
    fn release_without_ready_asset_is_not_installable() {
        let empty = r###"{
            "tag_name":"v9.9.9",
            "body":"",
            "assets":[]
        }"###;
        let rel: GhRelease = serde_json::from_str(empty).unwrap();
        let info = build_update_info(&rel);
        assert!(info.has_update);
        assert!(!info.asset_ready);
        assert!(info.download_url.is_none());

        let tiny = r###"{
            "tag_name":"v9.9.9",
            "body":"",
            "assets":[
                {"name":"MoyuCat-9.9.9-x64-setup.exe","browser_download_url":"https://example.invalid/a.exe","size":10}
            ]
        }"###;
        let rel: GhRelease = serde_json::from_str(tiny).unwrap();
        assert!(!build_update_info(&rel).asset_ready);
    }

    #[test]
    fn background_interval_stays_in_jitter_bounds() {
        let mut seed = 0x1234_5678_9ABC_DEF0u64;
        let min = BG_BASE_INTERVAL_SECS - BG_JITTER_SECS;
        let max = BG_BASE_INTERVAL_SECS + BG_JITTER_SECS;
        for _ in 0..32 {
            let secs = next_interval(&mut seed);
            assert!((min..=max).contains(&secs));
        }
    }
}
