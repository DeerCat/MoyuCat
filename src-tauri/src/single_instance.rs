//! Process-lifetime single-instance guard. A second GUI launch signals the
//! running instance to surface the pet, then exits before any window is built.
//! CLI modes (`--mcp`, `--hook`, `--agent-event`) return in main.rs before this
//! is reached, so AI clients never contend for the lock.

use std::sync::OnceLock;

const MUTEX_NAME: &str = "Local\\MoyuCat.SingleInstance.Mutex";
const WAKE_EVENT_NAME: &str = "Local\\MoyuCat.ShowExisting.Event";

static MUTEX_HANDLE: OnceLock<usize> = OnceLock::new();

#[cfg(windows)]
fn wide(name: &str) -> Vec<u16> {
    name.encode_utf16().chain(std::iter::once(0)).collect()
}

/// Take the named mutex. The handle is deliberately never closed: it stays
/// owned by this process until exit, so no other GUI instance can acquire it.
/// Returns false when another instance already holds it.
#[cfg(windows)]
pub fn acquire() -> bool {
    use windows_sys::Win32::Foundation::{GetLastError, ERROR_ALREADY_EXISTS};
    use windows_sys::Win32::System::Threading::CreateMutexW;

    let name = wide(MUTEX_NAME);
    unsafe {
        let handle = CreateMutexW(std::ptr::null(), 0, name.as_ptr());
        if handle.is_null() {
            // Unexpected failure: fail open so a broken API never blocks launch.
            return true;
        }
        if GetLastError() == ERROR_ALREADY_EXISTS {
            return false;
        }
        let _ = MUTEX_HANDLE.set(handle as usize);
        true
    }
}

#[cfg(not(windows))]
pub fn acquire() -> bool {
    true
}

/// Ask the running instance to reveal its pet. Fire-and-forget: a stray signal
/// when nothing is listening is harmless.
#[cfg(windows)]
pub fn signal_existing() {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{OpenEventW, SetEvent};

    const EVENT_MODIFY_STATE: u32 = 0x0002;
    let name = wide(WAKE_EVENT_NAME);
    unsafe {
        let event = OpenEventW(EVENT_MODIFY_STATE, 0, name.as_ptr());
        if !event.is_null() {
            let _ = SetEvent(event);
            let _ = CloseHandle(event);
        }
    }
}

#[cfg(not(windows))]
pub fn signal_existing() {}

/// Watch for wake signals and invoke `on_wake` on Tauri's main thread. The
/// auto-reset event is re-armed by SetEvent on each duplicate launch.
#[cfg(windows)]
pub fn start_wake_listener<F>(on_wake: F)
where
    F: Fn() + Send + 'static,
{
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{CreateEventW, WaitForSingleObject};

    const WAIT_OBJECT_0: u32 = 0;
    const INFINITE: u32 = 0xFFFF_FFFF;

    let name = wide(WAKE_EVENT_NAME);
    unsafe {
        let event = CreateEventW(std::ptr::null_mut(), 0, 0, name.as_ptr());
        if event.is_null() {
            return;
        }
        // HANDLE is a raw pointer and not Send; carry it as usize across threads.
        let raw = event as usize;
        std::thread::spawn(move || {
            let event = raw as *mut std::ffi::c_void;
            loop {
                if WaitForSingleObject(event, INFINITE) != WAIT_OBJECT_0 {
                    break;
                }
                on_wake();
            }
            let _ = CloseHandle(event);
        });
    }
}

#[cfg(not(windows))]
pub fn start_wake_listener<F>(_on_wake: F)
where
    F: Fn() + Send + 'static,
{
}

#[cfg(test)]
mod tests {
    #[test]
    fn non_windows_stubs_are_noops() {
        #[cfg(not(windows))]
        {
            assert!(super::acquire());
            super::signal_existing();
        }
    }
}
