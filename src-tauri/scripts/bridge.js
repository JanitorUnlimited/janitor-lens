// Use the destination of this request, even when another profile is active
// by the time the response arrives.
const lensBridge = (() => {
  const t = typeof lensT === 'function' ? lensT : key => key;
  if (window !== window.top || !['https://janitorai.com', 'https://www.janitorai.com'].includes(location.origin)) return;
  const relayPort = String(typeof lensBuild==='undefined' ? 8765 : lensBuild.port);
  const otherPort = String(typeof lensBuild==='undefined' ? 8766 : lensBuild.otherPort);
  const isRelay = url=>typeof url==='string' &&
    url.startsWith('http://127.0.0.1:'+relayPort+'/') &&
    /^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f-]{36}\/(?:v1(?:\/chat\/completions)?|chat\/completions)\/?$/.test(url);
  function reserved(url) {
    if (!url.includes(':'+relayPort) && !url.includes(':'+otherPort)) return false;
    try {
      const dest=new URL(url,location.href);
      return ['127.0.0.1','localhost','[::1]'].includes(dest.hostname) &&
        [relayPort,otherPort].includes(dest.port);
    } catch { return false; }
  }
  const nativeFetch = window.fetch;
  window.fetch = function (input, init) {
    const url = input instanceof Request ? input.url : String(input);
    const loopback = isRelay(url);
    if (!loopback && reserved(url)) {
      const message=t('Use the local proxy URL for this edition of Lens.');
      if (typeof lensContext!=='undefined') lensContext.notify(message);
      return Promise.reject(new Error(message));
    }
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
    if (!loopback && (method.toUpperCase() !== 'POST' ||
        !/^(?:https:\/\/|http:\/\/(?:localhost|127\.0\.0\.1):\d+)(?:[^?#]*\/(?:chat\/completions|v1)|api\.deepseek\.com)\/?$/i.test(url) ||
        /(^|\.)janitorai\.com$/i.test(new URL(url).hostname))) {
      return nativeFetch.apply(this, arguments);
    }
    if (typeof lensAccount!=='undefined' && !lensAccount.available) {
      const message=t('Wait for your Janitor profile.');
      if (typeof lensContext!=='undefined') lensContext.notify(message);
      return Promise.reject(new Error(message));
    }
    // Navigation may happen while authorizing the provider or reading the body.
    const chat = typeof lensAttachmentChat === 'function' ? lensAttachmentChat() : null;
    const context = typeof lensContext !== 'undefined' ? lensContext.snapshot(chat) : null;
    const request = new Request(input, init);
    if (context && typeof lensModelRoutes!=='undefined') {
      context.route=lensModelRoutes.snapshot(chat.id,request);
    }
    // A cross-profile override authorizes only the actual destination in send().
    const release = typeof lensDrafts !== 'undefined' && lensDrafts?.holdVisible();
    if (loopback || context?.route?.missing || context?.route?.destination) {
      return send(request, chat, context).finally(release);
    }
    // Ask using only the URL. Leave the body and headers of all other
    // configurations untouched. Never retry an already sent generation.
    const options = typeof lensTransport === 'function' ? lensTransport() : null;
    return window.__TAURI__.core.invoke('provider_matches', {url: request.url})
      .then(matches => matches ? send(request, chat, context, options) : nativeFetch.call(window, request))
      .finally(release);
  };

  async function send(request, chat, context, compatibility = null) {
    if (request.method !== 'POST') throw new TypeError(t('The local proxy only accepts POST requests.'));
    let original = await request.text();
    const route=context?.route;
    if (route?.missing || route?.override) {
      const fail=()=>{
        const message=t('The selected proxy changed. Check Lens Settings → Models.');
        lensContext.notify(message);
        throw new Error(message);
      };
      if (route.missing || !route.verified) fail();
      const payload=JSON.parse(original);
      // Only a generation for the original active profile is eligible. Keep
      // Janitor's messages, including its global and profile prompts, intact.
      if (!Array.isArray(payload?.messages) || !payload.messages.length || payload.model?.trim()!==route.from) fail();
      if (route.destination) {
        request=await providerRequest(route.destination,request.signal,request.headers.get('accept'));
      }
      payload.model=route.target.model;
      original=JSON.stringify(payload);
      compatibility=null;
    }
    if (context) {
      context.signal = request.signal;
      context.allowTools = typeof lensToolManager !== 'undefined' &&
        lensToolManager.supported(original,compatibility);
    }
    const body = context ? await lensContext.enrich(original, context) : original;
    const post = (payload,tracker) => dispatch(request,chat,context,compatibility,payload,tracker);
    // Hide any echoed story blocks even when this chat has no active trackers.
    const tracker = context?.tracker ?? (context?.recalling || context?.webTools?.length
      ? {start(){},complete(){},finish(){}} : undefined);
    if (context?.allowTools) {
      const tools = [...(context.memoryTools || []),...(context.webTools || [])];
      if (tracker?.inventoryTool || tools.length) {
        const observed=route?.target && (()=>{
          lensCapabilities.verify(route.target,'tools');
        });
        return lensToolManager.run(body,tracker,request.signal,post,tools,observed);
      }
    }
    const waiting=context && typeof lensFeedback!=='undefined' ?
      lensFeedback.progress(t('Waiting for reply…'),request.signal) : null;
    try { return await post(body,tracker); }
    finally { waiting?.(); }
  }

  // All rounds use the same snapshotted destination, credentials, media and
  // cancellation signal. Only the active native request has an abort listener.
  async function dispatch(request, chat, context, compatibility, body, tracker) {
    const { Channel, invoke } = window.__TAURI__.core;
    const id = crypto.randomUUID();
    const { signal, headers, url } = request;
    if (signal.aborted) throw signal.reason;
    return new Promise((resolve, reject) => {
      let controller, filter;
      let finished = false;
      tracker?.start();
      const finish = error => {
        if (finished) return;
        finished = true;
        tracker?.finish(error);
        signal.removeEventListener('abort', abort);
        if (error) {
          if (controller) controller.error(error);
          else reject(error);
        } else {
          controller?.close();
        }
      };
      function abort() {
        if (finished) return;
        finish(signal.reason ?? new DOMException(t('Request canceled.'), 'AbortError'));
        invoke('lens_cancel', { id }).catch(() => {});
      }
      signal.addEventListener('abort', abort, { once: true });
      function receive(frame) {
        if (finished) return;
        if (frame.status) {
          const empty = [204, 205, 304].includes(frame.status);
          if (!empty && frame.status >= 200 && frame.status < 300 && tracker) {
            filter = lensTrackerFilter(frame.contentType, tracker.complete);
          }
          const stream = empty ? null : new ReadableStream({
            start(value) { controller = value; },
            cancel: abort,
          });
          resolve(new Response(stream, {
            status: frame.status,
            headers: { 'Content-Type': frame.contentType },
          }));
        } else if (frame.done) {
          const tail = filter?.finish();
          if (tail?.length) controller.enqueue(tail);
          finish();
        } else if (controller) {
          const bytes = Uint8Array.from(atob(frame.data), c => c.charCodeAt(0));
          const chunk = filter ? filter.push(bytes) : bytes;
          if (chunk.length) controller.enqueue(chunk);
        }
      }
      const channel = new Channel(frame => {
        try { receive(frame); }
        catch (error) {
          // A malformed tracked response must never fall back to unfiltered bytes.
          finish(error);
          invoke('lens_cancel', { id }).catch(() => {});
        }
      });
      invoke('lens_fetch', {
        id, url, body, channel, compatibility, chat, imageSize:context?.prefs.size ?? null,
        pinnedTurns:context?.priority ?? [],
        authorization: headers.get('authorization'),
        accept: headers.get('accept'),
      }).catch(e => finish(new TypeError(String(e))));
    });
  }
  async function providerRequest({url,key},signal,accept) {
    const request = new Request(url,{method:'POST',signal,headers:{
      Accept:accept || 'application/json',...(key ? {Authorization:'Bearer '+key} : {})
    }});
    if (!isRelay(request.url) && reserved(request.url)) throw new Error(t('Use the local proxy URL for this edition of Lens.'));
    if (!isRelay(request.url) && !await window.__TAURI__.core.invoke('provider_matches',{url:request.url})) {
      throw new Error(t('Check the API URL in Proxy settings.'));
    }
    return request;
  }
  // Memory and visual prompts are isolated completions. Do not consume a
  // pending Continue, resolve attachments or process the result as a chat turn.
  async function completion({url,key,model},messages,signal,compatibility) {
    const request = await providerRequest({url,key},signal);
    // The Rust relay also expands attachment references in user content.
    // Protect literal references in custom prompts, older recaps and metadata.
    const clean=text=>text.replace(/\{\{(?:image|file):[\da-f-]+\}\}/gi,'[attachment]');
    const body = JSON.stringify({model,stream:false,messages:messages.map(({role,content})=>({
      role,content:Array.isArray(content)
        ? content.map(part=>part.type==='text' ? {...part,text:clean(part.text)} : part)
        : clean(content)
    })),...(compatibility?.protocol === 'completions' ? {max_tokens:4096} : {})});
    return dispatch(request,null,null,compatibility,body);
  }
  // An explicit check never enters a chat generation or the tool dispatcher.
  async function checkModel(target,payload,signal) {
    const request=await providerRequest(target,signal);
    const body=JSON.stringify({...payload,model:target.model,stream:false,max_tokens:128});
    return dispatch(request,null,null,null,body);
  }
  return {memory:completion,completion,checkModel,isRelay,reserved};
})();
