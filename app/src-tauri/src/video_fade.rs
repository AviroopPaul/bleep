//! Fades the avatar while a fullscreen video plays on its screen.
//!
//! A fullscreen app and a fullscreen video look the same as windows. The difference: a
//! playing video holds a "keep the display awake" power lock, and an editor does not. So
//! the avatar fades only when the front window on its screen fills that screen AND the app
//! that owns it (or one of its helper processes) holds that lock. Pausing the video
//! releases the lock, so the avatar comes back. It also comes back while the chat or a
//! bubble is open, since then bleep has something to show.
//!
//! No permission is needed: window owners and sizes, and power locks, are public.

use std::collections::HashSet;

use crate::windows::Rect;

/// One on-screen window, front to back.
#[derive(Clone, Copy, Debug)]
pub struct Win {
    pub pid: i32,
    pub layer: i64,
    pub bounds: Rect,
}

/// One power lock.
#[derive(Clone, Debug)]
pub struct Lock {
    /// The process that holds it.
    pub holder: i32,
    /// The process it was made for, when a system service holds it for an app.
    pub for_pid: Option<i32>,
    /// `AssertionTrueType`, else `AssertType`.
    pub kind: String,
    pub process: String,
}

/// The lock types a playing video holds.
const VIDEO_LOCKS: [&str; 2] = ["PreventUserIdleDisplaySleep", "NoDisplaySleepAssertion"];
/// Keep-awake tools hold the same lock without a video playing.
const KEEP_AWAKE: [&str; 1] = ["caffeinate"];
/// How close (in points) a window must be to the screen edges to count as fullscreen.
const SLACK: f64 = 2.0;

/// The apps that hold a video lock, as their responsible pids. A browser's helper process
/// (WebKit, Chrome Helper) maps to the browser itself.
pub fn video_apps(locks: &[Lock], responsible: impl Fn(i32) -> i32) -> HashSet<i32> {
    let mut out = HashSet::new();
    for l in locks {
        if !VIDEO_LOCKS.contains(&l.kind.as_str()) || KEEP_AWAKE.contains(&l.process.as_str()) {
            continue;
        }
        for pid in std::iter::once(l.holder).chain(l.for_pid) {
            out.insert(pid);
            out.insert(responsible(pid));
        }
    }
    out
}

fn fills(w: Rect, s: Rect) -> bool {
    (w.x - s.x).abs() <= SLACK && (w.y - s.y).abs() <= SLACK && (w.w - s.w).abs() <= SLACK && (w.h - s.h).abs() <= SLACK
}

/// True when the front normal window on `screen` (full bounds) fills it and its app holds
/// a video lock. `windows` is front to back. Our own windows are skipped.
pub fn video_fullscreen(windows: &[Win], screen: Rect, apps: &HashSet<i32>, own: i32, responsible: impl Fn(i32) -> i32) -> bool {
    let front = windows.iter().find(|w| {
        let (cx, cy) = (w.bounds.x + w.bounds.w / 2.0, w.bounds.y + w.bounds.h / 2.0);
        w.layer == 0 && w.pid != own && screen.contains(cx, cy)
    });
    let Some(front) = front else { return false };
    fills(front.bounds, screen) && (apps.contains(&front.pid) || apps.contains(&responsible(front.pid)))
}

#[cfg(target_os = "macos")]
mod mac {
    use super::{Lock, Win};
    use crate::windows::Rect;
    use core_foundation::array::{CFArray, CFArrayRef};
    use core_foundation::base::{CFType, TCFType};
    use core_foundation::dictionary::{CFDictionary, CFDictionaryRef};
    use core_foundation::number::CFNumber;
    use core_foundation::string::CFString;
    use std::ffi::c_void;

    #[link(name = "IOKit", kind = "framework")]
    unsafe extern "C" {
        fn IOPMCopyAssertionsByProcess(out: *mut CFDictionaryRef) -> i32;
    }
    #[link(name = "CoreGraphics", kind = "framework")]
    unsafe extern "C" {
        fn CGWindowListCopyWindowInfo(option: u32, relative_to: u32) -> CFArrayRef;
    }
    unsafe extern "C" {
        // libSystem. The app a helper process belongs to (WebKit's GPU process: Safari).
        fn responsibility_get_pid_responsible_for_pid(pid: i32) -> i32;
    }

    const ON_SCREEN_ONLY: u32 = 1 << 0;
    const EXCLUDE_DESKTOP: u32 = 1 << 4;

    type Dict = CFDictionary<*const c_void, *const c_void>;

    pub fn responsible(pid: i32) -> i32 {
        // SAFETY: plain libSystem call on a pid; returns -1 for unknown pids.
        let r = unsafe { responsibility_get_pid_responsible_for_pid(pid) };
        if r > 0 { r } else { pid }
    }

    fn get(d: &Dict, key: &str) -> Option<CFType> {
        let k = CFString::new(key);
        // SAFETY: values in these dictionaries are CF objects owned by the dictionary.
        d.find(k.as_concrete_TypeRef() as *const c_void).map(|v| unsafe { CFType::wrap_under_get_rule(*v) })
    }
    fn num(d: &Dict, key: &str) -> Option<f64> {
        get(d, key)?.downcast::<CFNumber>()?.to_f64()
    }
    fn text(d: &Dict, key: &str) -> Option<String> {
        Some(get(d, key)?.downcast::<CFString>()?.to_string())
    }
    fn as_dict(v: *const c_void) -> Option<Dict> {
        // SAFETY: `v` is a live CF object from an array or dictionary we hold.
        let t = unsafe { CFType::wrap_under_get_rule(v) };
        t.instance_of::<Dict>().then(|| unsafe { Dict::wrap_under_get_rule(v as CFDictionaryRef) })
    }

    /// On-screen windows, front to back.
    pub fn windows() -> Vec<Win> {
        // SAFETY: returns a new array (create rule) or null.
        let raw = unsafe { CGWindowListCopyWindowInfo(ON_SCREEN_ONLY | EXCLUDE_DESKTOP, 0) };
        if raw.is_null() {
            return vec![];
        }
        let arr: CFArray<*const c_void> = unsafe { CFArray::wrap_under_create_rule(raw) };
        arr.iter()
            .filter_map(|v| {
                let d = as_dict(*v)?;
                let b = get(&d, "kCGWindowBounds").and_then(|b| as_dict(b.as_CFTypeRef()))?;
                Some(Win {
                    pid: num(&d, "kCGWindowOwnerPID")? as i32,
                    layer: num(&d, "kCGWindowLayer")? as i64,
                    bounds: Rect { x: num(&b, "X")?, y: num(&b, "Y")?, w: num(&b, "Width")?, h: num(&b, "Height")? },
                })
            })
            .collect()
    }

    /// Every power lock, by process.
    pub fn locks() -> Vec<Lock> {
        let mut raw: CFDictionaryRef = std::ptr::null();
        // SAFETY: fills `raw` with a new dictionary (create rule) on success.
        if unsafe { IOPMCopyAssertionsByProcess(&mut raw) } != 0 || raw.is_null() {
            return vec![];
        }
        let by_pid: Dict = unsafe { Dict::wrap_under_create_rule(raw) };
        let (keys, vals) = by_pid.get_keys_and_values();
        let mut out = vec![];
        for (k, v) in keys.into_iter().zip(vals) {
            // SAFETY: keys are CFNumbers, values CFArrays of CFDictionaries, both owned by `by_pid`.
            let Some(pid) = unsafe { CFType::wrap_under_get_rule(k) }.downcast::<CFNumber>().and_then(|n| n.to_i32()) else { continue };
            let Some(arr) = unsafe { CFType::wrap_under_get_rule(v) }.downcast::<CFArray>() else { continue };
            for item in arr.iter() {
                let Some(d) = as_dict(*item) else { continue };
                if num(&d, "AssertLevel").unwrap_or(255.0) == 0.0 {
                    continue;
                }
                let Some(kind) = text(&d, "AssertionTrueType").or_else(|| text(&d, "AssertType")) else { continue };
                out.push(Lock {
                    holder: pid,
                    for_pid: num(&d, "AssertionOnBehalfOfPID").map(|p| p as i32),
                    kind,
                    process: text(&d, "Process Name").unwrap_or_default(),
                });
            }
        }
        out
    }
}

/// Checks every 1.5 s and fades or shows the avatar when the answer changes.
#[cfg(target_os = "macos")]
pub fn start(app: &tauri::AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let mut faded = false;
        loop {
            std::thread::sleep(std::time::Duration::from_millis(1500));
            let want = should_fade(&app);
            if want != faded {
                faded = want;
                set_faded(&app, want);
            }
        }
    });
}
#[cfg(not(target_os = "macos"))]
pub fn start(_app: &tauri::AppHandle) {}

#[cfg(target_os = "macos")]
fn should_fade(app: &tauri::AppHandle) -> bool {
    use tauri::Manager;
    if !crate::avatar::current(app).fade_for_video {
        return false;
    }
    let shown = |label: &str| app.get_webview_window(label).is_some_and(|w| w.is_visible().unwrap_or(false));
    // The chat or a bubble is open: bleep has something to show.
    if !shown("droid") || shown("chat") || shown("bubble") {
        return false;
    }
    let Some(screen) = crate::windows::droid_display(app) else { return false };
    let apps = video_apps(&mac::locks(), mac::responsible);
    !apps.is_empty() && video_fullscreen(&mac::windows(), screen, &apps, std::process::id() as i32, mac::responsible)
}

/// Fades the avatar out and lets clicks pass through it to the video, or brings it back.
pub fn set_faded(app: &tauri::AppHandle, on: bool) {
    use tauri::{Emitter, Manager};
    if let Some(d) = app.get_webview_window("droid") {
        let _ = d.set_ignore_cursor_events(on);
    }
    let _ = app.emit_to("droid", "droid://faded", on);
}

#[cfg(test)]
mod tests {
    use super::*;

    const SCREEN: Rect = Rect { x: 0.0, y: 0.0, w: 1512.0, h: 982.0 };
    const SIDE: Rect = Rect { x: 1512.0, y: 0.0, w: 1920.0, h: 1080.0 };
    const OWN: i32 = 1;
    const BROWSER: i32 = 100;
    const BROWSER_GPU: i32 = 101;
    const EDITOR: i32 = 200;

    fn resp(pid: i32) -> i32 {
        if pid == BROWSER_GPU { BROWSER } else { pid }
    }
    fn lock(holder: i32, kind: &str, process: &str) -> Lock {
        Lock { holder, for_pid: None, kind: kind.into(), process: process.into() }
    }
    fn win(pid: i32, layer: i64, bounds: Rect) -> Win {
        Win { pid, layer, bounds }
    }
    fn video(locks: &[Lock]) -> HashSet<i32> {
        video_apps(locks, resp)
    }

    #[test]
    fn fullscreen_video_fades() {
        let apps = video(&[lock(BROWSER, "PreventUserIdleDisplaySleep", "Google Chrome")]);
        let wins = [win(OWN, 3, Rect { x: 1300.0, y: 800.0, w: 132.0, h: 132.0 }), win(BROWSER, 0, SCREEN)];
        assert!(video_fullscreen(&wins, SCREEN, &apps, OWN, resp));
    }

    #[test]
    fn helper_process_lock_counts_for_its_app() {
        let apps = video(&[lock(BROWSER_GPU, "PreventUserIdleDisplaySleep", "com.apple.WebKit.GPU")]);
        assert!(video_fullscreen(&[win(BROWSER, 0, SCREEN)], SCREEN, &apps, OWN, resp));
        let made_for = Lock { for_pid: Some(BROWSER), ..lock(448, "PreventUserIdleDisplaySleep", "runningboardd") };
        assert!(video_fullscreen(&[win(BROWSER, 0, SCREEN)], SCREEN, &video(&[made_for]), OWN, resp));
    }

    #[test]
    fn fullscreen_app_without_video_stays() {
        let apps = video(&[lock(BROWSER, "PreventUserIdleDisplaySleep", "Google Chrome")]);
        // The editor is fullscreen in front; the video plays somewhere else.
        assert!(!video_fullscreen(&[win(EDITOR, 0, SCREEN), win(BROWSER, 0, SCREEN)], SCREEN, &apps, OWN, resp));
    }

    #[test]
    fn windowed_video_stays() {
        let apps = video(&[lock(BROWSER, "PreventUserIdleDisplaySleep", "Google Chrome")]);
        let windowed = Rect { x: 100.0, y: 60.0, w: 1200.0, h: 800.0 };
        assert!(!video_fullscreen(&[win(BROWSER, 0, windowed)], SCREEN, &apps, OWN, resp));
    }

    #[test]
    fn only_the_avatars_screen_counts() {
        let apps = video(&[lock(BROWSER, "PreventUserIdleDisplaySleep", "Google Chrome")]);
        let wins = [win(BROWSER, 0, SIDE), win(EDITOR, 0, SCREEN)];
        assert!(!video_fullscreen(&wins, SCREEN, &apps, OWN, resp));
        assert!(video_fullscreen(&wins, SIDE, &apps, OWN, resp));
    }

    #[test]
    fn other_locks_and_keep_awake_tools_do_not_count() {
        assert!(video(&[lock(BROWSER, "PreventUserIdleSystemSleep", "Google Chrome")]).is_empty());
        assert!(video(&[lock(EDITOR, "PreventUserIdleDisplaySleep", "caffeinate")]).is_empty());
        assert!(!video(&[lock(BROWSER, "NoDisplaySleepAssertion", "IINA")]).is_empty());
    }

    #[test]
    fn menu_bar_and_overlays_are_not_the_front_window() {
        let apps = video(&[lock(BROWSER, "PreventUserIdleDisplaySleep", "Google Chrome")]);
        let menu_bar = win(999, 25, Rect { x: 0.0, y: 0.0, w: 1512.0, h: 33.0 });
        assert!(video_fullscreen(&[menu_bar, win(BROWSER, 0, SCREEN)], SCREEN, &apps, OWN, resp));
    }

    /// Reads the real window list and power locks. Play a fullscreen video, then run:
    /// `cargo test --lib video_fade::tests::live -- --ignored --nocapture`
    #[cfg(target_os = "macos")]
    #[test]
    #[ignore]
    fn live() {
        let wins = mac::windows();
        let locks = mac::locks();
        let apps = video_apps(&locks, mac::responsible);
        println!("{} windows, front normal: {:?}", wins.len(), wins.iter().find(|w| w.layer == 0));
        for l in locks.iter().filter(|l| VIDEO_LOCKS.contains(&l.kind.as_str())) {
            println!("video lock: {l:?} -> app {}", mac::responsible(l.holder));
        }
        println!("video apps: {apps:?}");
        assert!(!wins.is_empty());
    }
}
