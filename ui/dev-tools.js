// Only Lens Dev injects this shortcut into the local tools window.
document.addEventListener('DOMContentLoaded',()=>{
  const anchor=document.querySelector('.browser');
  if (!anchor || location.pathname!=='/index.html' && location.pathname!=='/') return;
  anchor.insertAdjacentHTML('beforebegin', `<section class="demo">
      <svg class="landscape" viewBox="0 0 194 140" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id="sky" x2="0.1" y2="1">
            <stop stop-color="#8173da"/><stop offset="1" stop-color="#ffc0c1"/>
          </linearGradient>
          <clipPath id="frame"><rect x="44" y="29" width="118" height="82" rx="9"/></clipPath>
        </defs>
        <rect x="40" y="21" width="122" height="90" rx="12" transform="rotate(10 101 66)" fill="#52497e" stroke="#887cb7"/>
        <g transform="rotate(-8 103 70)">
          <g clip-path="url(#frame)">
            <path fill="url(#sky)" d="M44 29h118v82H44z"/>
            <circle cx="120" cy="56" r="13" fill="#ffe2c5"/>
            <path d="m44 87 36-32 35 34 31-23 16 13v32H44Z" fill="#7667c5"/>
            <path d="m44 101 26-19 19 10 42-22 31 22v19H44Z" fill="#4a408c"/>
            <path d="m44 85 51 18 42-13 25 6v15H44Z" fill="#312e60"/>
          </g>
          <rect x="44" y="29" width="118" height="82" rx="9" stroke="#ded8ff" stroke-width="4"/>
        </g>
        <path d="M26 40q1 10 11 11-10 1-11 11-1-10-11-11 10-1 11-11M154 96q1 14 15 15-14 1-15 15-1-14-15-15 14-1 15-15" fill="#e1dcff"/>
        <circle cx="23" cy="80" r="2" fill="#a296ef"/>
        <circle cx="177" cy="85" r="3" fill="#bfb3ff"/>
      </svg>
      <h2>Paste images in chat <span class="keys"><kbd data-modifier>Ctrl</kbd><kbd>V</kbd></span></h2>
      <button id="demo" class="link" type="button" disabled>
        Test image paste locally
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 8h12m-5-5 5 5-5 5"/></svg>
      </button>
    </section>`);
  const section=anchor.previousElementSibling;
  const key=section.querySelector('[data-modifier]');
  if (/^mac/i.test(navigator.userAgentData?.platform || navigator.platform)) {
    key.textContent='⌘';
    key.setAttribute('aria-label','Command');
  }
  window.lensT?.bind(section);
  const button=section.querySelector('#demo');
  button.disabled=false;
  button.addEventListener('click',async()=>{
    button.disabled=true;
    try {
      await window.__TAURI_INTERNALS__.invoke('open_demo');
    } catch (error) {
      const status=document.getElementById('error');
      status.textContent=String(error);
      status.hidden=false;
    } finally {
      button.disabled=false;
    }
  });
},{once:true});
