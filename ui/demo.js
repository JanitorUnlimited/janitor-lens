(() => {
  "use strict";

  const t = window.lensT || (key => key);
  const editor = document.querySelector("#message");
  const sample = document.querySelector("#sample");
  const check = document.querySelector("#check");
  const empty = document.querySelector("#empty");
  const article = document.querySelector(".message");
  const result = document.querySelector("#result");
  const copyMessage = document.querySelector("#copy-message");
  let checkedMessage = "";
  let currentReport = "";
  window.addEventListener("lens-locale", () => {
    if (!result.hidden && currentReport) result.textContent=t(currentReport.message)+currentReport.suffix;
  });

  copyMessage.addEventListener("click", async () => {
    copyMessage.disabled = true;
    copyMessage.setAttribute("aria-busy","true");
    try {
      await window.__TAURI_INTERNALS__.invoke("copy_for_browser", { message: checkedMessage });
      report("Copied. Paste into a JanitorAI chat that uses the Lens browser proxy.");
    } catch (error) {
      report(String(error), true);
    } finally {
      copyMessage.disabled = false;
      copyMessage.removeAttribute("aria-busy");
    }
  });

  function report(message, error = false, suffix = "") {
    currentReport = {message,suffix};
    empty.hidden = true;
    result.textContent = t(message) + suffix;
    result.classList.toggle("error", error);
    result.hidden = false;
  }

  editor.addEventListener("input", () => {
    const hasAttachment = editor.value.includes("{{image:");
    check.disabled = !hasAttachment;
    copyMessage.hidden = article.hidden = result.hidden = true;
    checkedMessage = "";
    empty.hidden = hasAttachment;
    if (hasAttachment) report("Ready to check. You can add a message below.");
  });

  editor.form.addEventListener("submit", async event => {
    event.preventDefault();
    const message = editor.value;
    editor.readOnly = sample.disabled = check.disabled = true;
    check.setAttribute("aria-busy","true");
    try {
      const formats = await window.__TAURI_INTERNALS__.invoke("check_message", { message });
      editor.value = "";
      editor.dispatchEvent(new Event("input", { bubbles: true }));
      // The injected script replaces the markers, just as it does in chat history.
      article.textContent = message;
      article.hidden = false;
      checkedMessage = message;
      copyMessage.hidden = false;
      report("Check passed", false, " · " + formats.join(", ") + " → image_url");
    } catch (error) {
      report(String(error), true);
    } finally {
      editor.readOnly = sample.disabled = false;
      check.removeAttribute("aria-busy");
      check.disabled = !editor.value.includes("{{image:");
      editor.focus();
    }
  });

  // Send a generated image through the real paste handler without changing the clipboard.
  sample.addEventListener("click", () => {
    const canvas = document.createElement("canvas");
    canvas.width = 540;
    canvas.height = 300;
    const ctx = canvas.getContext("2d");
    const sky = ctx.createLinearGradient(0, 0, 0, 300);
    sky.addColorStop(0, "#7564ca");
    sky.addColorStop(1, "#ffc4bc");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, 540, 300);
    ctx.fillStyle = "#ffe6cb";
    ctx.beginPath();
    ctx.arc(378, 102, 57, 0, 2 * Math.PI);
    ctx.fill();
    ctx.fillStyle = "#6453a6";
    ctx.fill(new Path2D("M0 180L98 85L264 216L451 126L540 211V300H0Z"));
    ctx.fillStyle = "#332d66";
    ctx.fill(new Path2D("M0 178L170 235L346 162L540 238V300H0Z"));
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    ctx.font = "bold 62px Menlo, monospace";
    ctx.fillText(String(1000 + Math.floor(Math.random() * 9000)), 270, 274);

    canvas.toBlob(blob => {
      if (!blob) return report("Couldn’t create the sample image.", true);
      const clipboard = new DataTransfer();
      clipboard.items.add(new File([blob], "sample.png", { type: "image/png" }));
      const paste = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(paste, "clipboardData", { value: clipboard });
      editor.focus();
      if (editor.dispatchEvent(paste)) report("Image paste is unavailable. Reopen this window and try again.", true);
    });
  });
})();
