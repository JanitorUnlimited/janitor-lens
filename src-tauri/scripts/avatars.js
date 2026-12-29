// Resolve only profile pictures already displayed by the current conversation.
// Keep the original URL inside this webview. A provider receives pixels only.
const lensAvatars = (() => {
  const t=typeof lensT==='function' ? lensT : (text=>text);
  const identities = new Map();
  const sources = new WeakMap();
  const encoded = new WeakMap();
  const invalid = () => new Error(t('This avatar is unavailable.'));
  const maxEdge = 512;

  function filename(raw) {
    if (typeof raw !== 'string') return '';
    try {
      const path = new URL(raw, location.origin).pathname;
      return decodeURIComponent(path.slice(path.lastIndexOf('/') + 1));
    } catch { return ''; }
  }

  function identity(profile) {
    return filename(profile?.avatar ?? profile?.avatar_url ?? profile?.avatarUrl);
  }

  function load(id, data) {
    const chat = data?.chat;
    if (String(chat?.id) !== String(id)) return;
    const personaId = chat.persona_id ?? chat.personaId;
    const selected = chat.persona ?? (personaId != null && Array.isArray(data.personas)
      ? data.personas.find(p => String(p?.id) === String(personaId)) : null);
    identities.set(String(id), {
      character: identity(data.character ?? chat.character),
      persona: identity(selected),
    });
    if (identities.size > 12) identities.delete(identities.keys().next().value);
  }

  function source(img) {
    if (!img.complete || !img.naturalWidth || !img.naturalHeight || !img.isConnected) return '';
    try {
      const url = new URL(img.currentSrc || img.src);
      if (url.protocol !== 'https:' || url.username || url.password || url.port ||
        !/(^|\.)(janitorai|jani)\.com$/i.test(url.hostname)) return '';
      return url.href;
    } catch { return ''; }
  }

  function snapshot(id, prefs) {
    if (!id || !prefs || (!prefs.character && !prefs.persona) ||
        location.pathname.match(/^(?:\/[a-z]{2})?\/chats?\/([^/]+)/)?.[1] !== String(id)) return [];
    const known = identities.get(String(id));
    const refs = [];
    const add = (label, img) => {
      const src = img && source(img);
      if (!src || refs.some(r => r.src === src)) return;
      const ref = Object.freeze({label, src});
      sources.set(ref, img);
      refs.push(ref);
    };

    // The active persona can change without reloading the transcript.
    const selector = '[class*="_controlsLeft_"] img, [class*="_personaSelector_"] img';
    const current = Array.from(document.querySelectorAll(selector)).find(img => source(img));
    const pictures = Array.from(document.querySelectorAll('[class*="_messagesMain_"] img'))
      .filter(img => !img.closest('[data-lens-attachment], [data-jai-image], [data-lens-tray], [class*="markdown" i]') && source(img));
    const byName = name => name && pictures.find(img => filename(source(img)) === name);
    const avatar = img => /^(?:avatar|аватар)$/i.test(img.alt || '') || img.closest('[class*="avatar" i]');

    if (prefs.character) {
      // Avoid guessing by message order. Users can scroll past the introduction,
      // and embedded images in Markdown may come from the same CDN.
      const character = byName(known?.character)
        || pictures.find(img => avatar(img) && /\/(bot|character)-avatars?\//i.test(new URL(source(img)).pathname))
        || pictures.find(img => img.closest('[class*="characterAvatar" i], [class*="botAvatar" i], a[href^="/"][href*="/characters/"]'))
        || pictures.find(img => avatar(img) && typeof lensHistory !== 'undefined'
          && lensHistory.identify(img)?.row.role === 'assistant');
      add('Character avatar', character);
    }
    if (prefs.persona) add('Persona avatar', current || byName(known?.persona));
    return refs;
  }

  function render(image) {
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    if (!width || !height || width * height > 24_000_000) throw invalid();
    const scale = Math.min(1, maxEdge / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  }

  async function resolve(ref) {
    const img = sources.get(ref);
    if (!img || source(img) !== ref.src) throw invalid();
    const cached = encoded.get(img);
    if (cached?.src === ref.src) return cached.url;
    let url;
    try {
      url = render(img);
    } catch (error) {
      // Cross-origin <img> elements often display without CORS. Only use
      // their pixels if an anonymous request passes the browser's CORS check.
      if (error.name !== 'SecurityError') throw error;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const response = await fetch(ref.src, {
          credentials:'omit', mode:'cors', redirect:'error', referrerPolicy:'no-referrer',
          signal:controller.signal,
        });
        if (!response.ok || !/^image\/(png|jpeg|webp|gif|avif)\b/i.test(response.headers.get('content-type'))
            || Number(response.headers.get('content-length')) > 8 * 1024 * 1024) throw invalid();
        const blob = await response.blob();
        if (blob.size > 8 * 1024 * 1024) throw invalid();
        const bitmap = await createImageBitmap(blob);
        try { url = render(bitmap); } finally { bitmap.close(); }
      } finally { clearTimeout(timer); }
    }
    if (!url.startsWith('data:image/png;base64,') || source(img) !== ref.src) throw invalid();
    encoded.set(img, {src:ref.src, url});
    return url;
  }

  return {load, snapshot, resolve};
})();
