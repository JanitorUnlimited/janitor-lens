(() => {
  "use strict";

  const t = window.lensT || ((key, vars) => key.replace(/\{(\w+)\}/g, (token,k) => vars?.[k] ?? token));
  const byId = id => document.getElementById(id);
  const input = byId("url");
  if (window.lensBuild?.dev) {
    document.querySelector('header h1').textContent='Lens Dev';
    document.title='Lens Dev';
  }
  const save = byId("save");
  const copy = byId("copy");
  const hint = byId("provider-help");
  const statusLine = byId("status");
  const lastRequest = byId("last-request");
  const errorBox = byId("error");
  const invoke = (command, args) => window.__TAURI_INTERNALS__.invoke(command, args);
  const timeFormat = () => new Intl.DateTimeFormat(t.locale || "en", { timeStyle: "medium", hourCycle: "h23" });
  let clock = timeFormat();
  const defaultHint = "Use a URL ending in /v1 or /chat/completions. Leave out the API key.";

  let settings;
  let busy = false;
  let feedbackTimer;
  let reading = false;

  function write(id, text) {
    const element = byId(id);
    if (element.textContent !== text) element.textContent = text;
  }

  function enableUpdates() {
    const panel = byId("updates");
    const action = byId("update-action");
    const automatic = byId("auto-update");
    const progress = byId("update-progress");
    const dialog = byId("update-dialog");
    let revision = 0;
    let info = {state:"idle"};
    let pending;
    panel.hidden = false;

    function render(next) {
      if (dialog.open && (next.version !== info.version || next.state !== "available")) dialog.close();
      info = next;
      const {state, version, current, notes, total, downloaded} = info;
      const available = state === "available";
      const working = ["checking", "downloading", "installing"].includes(state);
      panel.dataset.state = state;
      automatic.checked = Boolean(info.automatic);
      automatic.disabled = !current || working || !!pending;
      action.disabled = working || !!pending;
      action.classList.toggle("primary", available);
      action.setAttribute("aria-busy", String(working || !!pending));
      if (available) action.setAttribute("aria-haspopup", "dialog");
      else action.removeAttribute("aria-haspopup");
      write("installed-version", current || "");
      write("update-action", t(available ? "Update…" : "Check for updates"));
      write("restart-title", t("Install Lens {version}?", {version}));
      const messages = {
        checking: "Checking for updates…",
        current: "Lens is up to date.",
        unpublished: "No public release is available yet.",
        available: "Lens {version} is available.",
        downloading: "Downloading update…",
        installing: "Installing update…",
        error: info.error || "Could not check for updates."
      };
      write("update-message", t(messages[state] || "", {version}));
      progress.hidden = state !== "downloading";
      if (total > 0) {
        progress.max = total;
        progress.value = downloaded;
      } else progress.removeAttribute("value");
      // Release descriptions are untrusted plain text, including any markup.
      byId("update-notes").hidden = !available || !notes;
      write("update-notes", available ? notes || "" : "");
    }

    async function request(command = "update_status", args) {
      const id = ++revision;
      const read = command === "update_status";
      if (!read) {
        pending = command;
        render(info);
      }
      try {
        const result = await invoke(command, args);
        // A check can publish progress while its final result is still pending.
        if (result && (!read || id === revision)) {
          ++revision;
          render(result);
        }
      } catch {
        if (!read || id === revision) {
          ++revision;
          const error = command === "install_update" ? "Could not install the update."
            : command === "set_auto_update" ? "Could not save settings." : "Could not check for updates.";
          render({...info, state:"error", error});
        }
      } finally {
        if (pending === command) {
          pending = null;
          render(info);
        }
      }
    }

    automatic.addEventListener("change", () => request("set_auto_update", {enabled:automatic.checked}));
    action.addEventListener("click", () => {
      if (info.state === "available") dialog.showModal();
      else request("check_update");
    });
    byId("cancel-update").addEventListener("click", () => dialog.close());
    byId("install-update").addEventListener("click", () => {
      if (!dialog.open || info.state !== "available" || pending) return;
      dialog.close();
      request("install_update", {version:info.version});
    });
    window.addEventListener("lens-update-changed", () => request());
    window.addEventListener("lens-locale", () => render(info));
    window.addEventListener("lens-open-updates", () => {
      panel.scrollIntoView({block:"start"});
      action.focus({preventScroll:true});
      request();
    });
    request();
  }

  if (window.lensBuild?.dev === false) enableUpdates();

  async function updateLastRequest() {
    if (document.hidden || reading) return;
    reading = true;
    try {
      const data = await invoke("last_request");
      const present = Number.isFinite(data?.time);
      const failed = present && !(data.status >= 200 && data.status < 300);
      lastRequest.classList.toggle("failed", failed);
      byId("http").hidden = !present;
      write("when", present ? clock.format(data.time * 1000) : "");
      write("host", present ? data.provider || t("Provider") : t("No requests yet"));
      write("http", !present ? "" : data.status ? "HTTP " + data.status : t("No response"));
      if (failed) {
        write("result", t(data.hint || "") || t("Check the selected profile in JanitorAI."));
      } else if (present) {
        write("result", data.images
          ? t(data.images === 1 ? "{n} image in the request" : "{n} images in the request",{n:data.images})
          : t("No images in the request"));
      } else {
        write("result", t("Send a chat message to see the provider and response status here."));
      }
    } catch {
      lastRequest.classList.remove("failed");
      byId("http").hidden = true;
      write("when", "");
      write("host", t("Status unavailable"));
      write("result", t("Checking again in a moment…"));
    } finally {
      reading = false;
    }
  }

  function changed() {
    return settings && input.value.trim() !== settings.upstreamUrl;
  }

  function updateControls() {
    input.readOnly = busy;
    input.disabled = !settings;
    save.disabled = busy || !changed();
    copy.disabled = busy || !settings?.online || changed();
    byId("open").disabled = busy;
  }

  function setError(message) {
    errorBox.hidden = !message;
    errorBox.textContent = t(message || "");
  }

  function showSettings(value) {
    settings = value;
    input.value = value.upstreamUrl;
    // Only the native clipboard command exposes the complete local URL.
    byId("address").textContent = value.proxyUrl?.replace(/\/[\da-f-]{36}\//i, "/••••/") || t("Unavailable");
    statusLine.dataset.online = String(value.online);
    statusLine.textContent = value.online ? t("Browser proxy online") : t("Browser proxy offline");
    setError(value.error);
  }

  function clearFeedback() {
    clearTimeout(feedbackTimer);
    save.textContent = t("Save");
    copy.textContent = t("Copy URL");
    for (const button of [save, copy]) button.classList.remove("done");
  }

  function feedback(button, text) {
    button.classList.add("done");
    button.textContent = text;
    feedbackTimer = setTimeout(clearFeedback, 2200);
  }

  async function run(action) {
    if (busy) return;
    if (action === "save_upstream" && (!changed() || !input.reportValidity())) return;
    if (action === "copy_proxy" && (!settings?.online || changed())) return;

    clearFeedback();
    setError(settings?.error);
    busy = true;
    const control = {save_upstream:save, copy_proxy:copy, open_janitor:byId("open")}[action];
    control?.setAttribute("aria-busy","true");
    updateControls();
    try {
      if (action === "get_settings") {
        showSettings(await invoke(action));
      } else if (action === "save_upstream") {
        showSettings(await invoke(action, { url: input.value.trim() }));
        hint.textContent = t("Copy the new local URL and update the key in your browser.");
        feedback(save, t("Saved"));
      } else {
        await invoke(action);
        if (action === "copy_proxy") feedback(copy, t("Copied"));
      }
    } catch (error) {
      if (!settings) {
        statusLine.dataset.online = "false";
        statusLine.textContent = t("Proxy unavailable");
      }
      setError(String(error));
    } finally {
      busy = false;
      control?.removeAttribute("aria-busy");
      updateControls();
    }
  }

  input.addEventListener("input", () => {
    hint.textContent = changed() ? t("Save changes to update the local URL.") : t(defaultHint);
    clearFeedback();
    setError(settings?.error);
    updateControls();
  });
  byId("provider").addEventListener("submit", event => {
    event.preventDefault();
    run("save_upstream");
  });
  document.querySelector(".browser").addEventListener("toggle", ({ currentTarget }) => {
    if (currentTarget.open) currentTarget.scrollIntoView({ block: "nearest" });
  });
  copy.addEventListener("click", () => run("copy_proxy"));
  byId("open").addEventListener("click", () => run("open_janitor"));
  run("get_settings");
  updateLastRequest();
  window.addEventListener("focus", updateLastRequest);
  document.addEventListener("visibilitychange", updateLastRequest);
  setInterval(updateLastRequest, 2000);
  window.addEventListener("lens-locale", () => {
    clock = timeFormat();
    if (settings) {
      statusLine.textContent = settings.online ? t("Browser proxy online") : t("Browser proxy offline");
      hint.textContent = changed() ? t("Save changes to update the local URL.") : t(defaultHint);
      clearFeedback();
    }
    updateLastRequest();
  });
})();
