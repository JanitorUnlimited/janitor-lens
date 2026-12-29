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

#[cfg(not(target_os = "macos"))]
pub async fn availability(_view: &Webview) -> (bool, bool) {
    // The History API exposes the length, but not the current entry's index.
    (true, true)
}

#[cfg(not(target_os = "macos"))]
pub fn navigate(view: &Webview, forward: bool) -> tauri::Result<()> {
    view.eval(if forward {
        "window.history.forward()"
    } else {
        "if (window.navigation?.canGoBack ?? window.history.length > 1) { window.history.back() } else { window.dispatchEvent(new Event('lens-chat-back')) }"
    })
}
