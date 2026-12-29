//! Use the selected webview's own back-forward list, including in-page navigation.
#[cfg(target_os = "macos")]
use objc2_web_kit::WKWebView;
use tauri::Webview;

#[cfg(target_os = "macos")]
fn with_native(
    view: &Webview,
    action: impl FnOnce(&WKWebView) + Send + 'static,
) -> tauri::Result<()> {
    view.with_webview(move |platform| {
        // SAFETY: Tauri supplies a WKWebView on the main thread. The borrow is
        // confined to this callback and never crosses an await or thread boundary.
        if let Some(native) = unsafe { platform.inner().cast::<WKWebView>().as_ref() } {
            action(native);
        }
    })
}

#[cfg(target_os = "macos")]
pub async fn availability(view: &Webview) -> (bool, bool) {
    let (send, receive) = tokio::sync::oneshot::channel();
    let dispatched = with_native(view, move |native| {
        // SAFETY: with_native runs these WKWebView getters on the main thread.
        let flags = unsafe { (native.canGoBack(), native.canGoForward()) };
        let _ = send.send(flags);
    });
    if dispatched.is_err() {
        return (false, false);
    }
    // Closing a tab before its callback runs drops the sender.
    receive.await.unwrap_or_default()
}

#[cfg(target_os = "macos")]
pub fn navigate(view: &Webview, forward: bool) -> tauri::Result<()> {
    let page = view.clone();
    with_native(view, move |native| {
        // SAFETY: the main thread owns the WKWebView. A chat opened by
        // Continue can start without a previous item. Retain the site's
        // original Back action for that case.
        unsafe {
            if forward {
                let _ = native.goForward();
            } else if native.canGoBack() {
                let _ = native.goBack();
            } else {
                let _ = page.eval("window.dispatchEvent(new Event('lens-chat-back'))");
            }
        }
    })
}

// WebView2's native history includes entries across origins. The page's
// Navigation API can omit these, including after a sign-in redirect.
#[cfg(windows)]
pub async fn availability(view: &Webview) -> (bool, bool) {
    let (send, receive) = tokio::sync::oneshot::channel();
    let dispatched = view.with_webview(move |platform| {
        // SAFETY: WebView2 COM interfaces stay on the UI thread. The two
        // out parameters live until their respective synchronous calls return.
        unsafe {
            if let Ok(web) = platform.controller().CoreWebView2() {
                let mut back = Default::default();
                let mut forward = Default::default();
                if web.CanGoBack(&mut back).is_ok() && web.CanGoForward(&mut forward).is_ok() {
                    let _ = send.send((bool::from(back), bool::from(forward)));
                }
            }
        }
    });
    if dispatched.is_err() {
        return (false, false);
    }
    receive.await.unwrap_or_default()
}

#[cfg(windows)]
pub fn navigate(view: &Webview, forward: bool) -> tauri::Result<()> {
    let page = view.clone();
    view.with_webview(move |platform| {
        // SAFETY: the controller, webview and out parameter are only used
        // within this UI-thread callback while the tab is alive.
        unsafe {
            let Ok(web) = platform.controller().CoreWebView2() else {
                return;
            };
            if forward {
                let _ = web.GoForward();
            } else {
                let mut back = Default::default();
                if web.CanGoBack(&mut back).is_ok() {
                    if bool::from(back) {
                        let _ = web.GoBack();
                    } else {
                        let _ = page.eval("window.dispatchEvent(new Event('lens-chat-back'))");
                    }
                }
            }
        }
    })
}

// Only the native list can distinguish a new chat from a page reached via a
// redirect, or a back navigation with no preceding entry but a forward entry.
#[cfg(target_os = "linux")]
pub async fn availability(view: &Webview) -> (bool, bool) {
    use webkit2gtk::WebViewExt;
    let (send, receive) = tokio::sync::oneshot::channel();
    let dispatched = view.with_webview(move |platform| {
        let web = platform.inner();
        let _ = send.send((web.can_go_back(), web.can_go_forward()));
    });
    if dispatched.is_err() {
        return (false, false);
    }
    receive.await.unwrap_or_default()
}

#[cfg(target_os = "linux")]
pub fn navigate(view: &Webview, forward: bool) -> tauri::Result<()> {
    use webkit2gtk::WebViewExt;
    let page = view.clone();
    view.with_webview(move |platform| {
        let web = platform.inner();
        if forward {
            web.go_forward();
        } else if web.can_go_back() {
            web.go_back();
        } else {
            let _ = page.eval("window.dispatchEvent(new Event('lens-chat-back'))");
        }
    })
}

// Fallback for platforms without a native history integration.
#[cfg(any(test, not(any(target_os = "macos", target_os = "linux", windows))))]
fn web_flags(raw: &str) -> (bool, bool) {
    let Ok((back, forward, length)) =
        serde_json::from_str::<(Option<bool>, Option<bool>, u32)>(raw)
    else {
        return (false, false);
    };
    (back.unwrap_or(length > 1), forward.unwrap_or(length > 1))
}

#[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
pub async fn availability(view: &Webview) -> (bool, bool) {
    let (send, mut receive) = tokio::sync::mpsc::channel(1);
    let dispatched = view.eval_with_callback(
        "[window.navigation?.canGoBack, window.navigation?.canGoForward, window.history.length]",
        move |json| {
            let _ = send.try_send(web_flags(&json));
        },
    );
    if dispatched.is_err() {
        return (false, false);
    }
    // The webview can discard a callback during a navigation.
    tokio::time::timeout(std::time::Duration::from_secs(1), receive.recv())
        .await
        .ok()
        .flatten()
        .unwrap_or_default()
}

#[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
pub fn navigate(view: &Webview, forward: bool) -> tauri::Result<()> {
    view.eval(if forward {
        "window.history.forward()"
    } else {
        "if (window.navigation?.canGoBack ?? window.history.length > 1) { window.history.back() } else { window.dispatchEvent(new Event('lens-chat-back')) }"
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn navigation_flags_use_the_entry_direction_when_available() {
        assert_eq!(web_flags("[false,true,5]"), (false, true));
        assert_eq!(web_flags("[true,false,5]"), (true, false));
        assert_eq!(web_flags("[null,null,1]"), (false, false));
        assert_eq!(web_flags("[null,null,3]"), (true, true));
        assert_eq!(web_flags("null"), (false, false));
        assert_eq!(web_flags("[true,false,-1]"), (false, false));
    }
}
