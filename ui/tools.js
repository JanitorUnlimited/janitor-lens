"use strict";

if (window.lensT && Object.hasOwn(window.lensT,'bind')) {
  window.lensT.bind(document.body);
  window.lensT.bind(document.querySelector('title'));
}

window.addEventListener("lens-theme", ({ detail }) => {
  if (detail === "original" || detail === "dark") {
    document.documentElement.dataset.lensTheme = detail;
  }
});

if (/^mac/i.test(navigator.userAgentData?.platform || navigator.platform)) {
  for (const key of document.querySelectorAll("[data-modifier]")) {
    key.textContent = "⌘";
    key.setAttribute("aria-label", "Command");
  }
}
