// Janitor prepares a proxy request before handing it to the browser. Use
// that boundary on a dedicated client. The live generator, composer, and
// reply/save handlers are never called or patched.
const lensAppearanceRequest=(()=>{
  const t=typeof lensT==='function' ? lensT : (text=>text);
  const unsupported=()=>new Error(t('Janitor could not prepare a character description for this proxy. Add a description manually.'));
  const busy=store=>store.generationStore?.isGenerationProcessing || store.summaryStore?.isGeneratingSummary;

  function supported(store,target) {
    const {chat,character}=store?.chatInfo ?? {};
    const owner=store?.userStore;
    const generation=store?.generationStore;
    const generator=generation?.chatGenerateInstance;
    const client=generator?.nineClient;
    if (!chat || !character || character.allow_proxy!==true || !chat.user_id ||
        String(chat.character_id)!==String(character.id) ||
        !owner?.isAuth || String(owner.profile?.id)!==String(chat.user_id) || store.canEdit===false ||
        owner.config?.api!=='openai' || owner.config.open_ai_mode!=='proxy' || !target?.model ||
        typeof generation?.getStreamingGenerateResponse!=='function' ||
        typeof generator?.generate!=='function' || typeof client?.fetchOpenAIProxyGenerate!=='function' ||
        typeof client.abort!=='function') return false;
    const active=new lensModelRoutes.Routes(String(chat.id)).active;
    return active?.id===target.id && active.url===target.url;
  }

  // This preparation has no history, persona, recap, preset or user prompt.
  // Some versions return structured Personality, others supply the character
  // context in system messages. Never include chat turns, examples or debug.
  function characterContext(data,instruction) {
    const explicit=data?.character?.personality ?? data?.personality;
    if (typeof explicit==='string' && explicit.trim()) return explicit.trim();
    if (!Array.isArray(data?.messages)) throw unsupported();
    const parts=[];
    for (const message of data.messages) {
      if (!['system','developer'].includes(message?.role)) continue;
      const text=typeof message.content==='string' ? message.content :
        Array.isArray(message.content) ? message.content.filter(p=>p?.type==='text' && typeof p.text==='string')
          .map(p=>p.text).join('\n') : '';
      const content=text.replaceAll(instruction,'').trim();
      if (content) parts.push(content);
    }
    if (!parts.length) throw unsupported();
    return parts.join('\n\n');
  }

  async function prepare(store,target,instruction,signal,verify) {
    if (!supported(store,target)) throw unsupported();
    if (busy(store)) throw new Error(t('Wait for the current generation to finish.'));
    const live=store.generationStore;
    const {chat}=store.chatInfo;
    const owner=store.userStore.profile;
    const current=()=>{
      verify();
      if (store!==lensModelRoutes.chatStoreFor(String(chat.id)) || !supported(store,target) ||
          store.generationStore!==live || String(store.chatInfo.chat.character_id)!==String(chat.character_id) ||
          busy(store)) throw unsupported();
    };
    const Client=live.chatGenerateInstance.nineClient.constructor;
    const Generator=live.chatGenerateInstance.constructor;
    const client=new Client();
    const generator=new Generator(client);
    if (client===live.chatGenerateInstance.nineClient || generator===live.chatGenerateInstance ||
        generator.nineClient!==client) throw unsupported();

    // The site's own session handling stays inside its request builder.
    // No API key, other connections or profile bio enter this preparation.
    const config={api:'openai',open_ai_mode:'proxy',openAiModel:target.model,
      open_ai_reverse_proxy:target.url,open_ai_jailbreak_prompt:instruction,
      proxy_global_prompt:'',text_streaming:false,generation_settings:{}};
    const scope={
      settingsStore:live.settingsStore,
      storageStore:{chatSettings:{}},
      userStore:{config,profile:{id:owner.id,name:owner.name,entitlements:owner.entitlements},
        forcedPromptGenerationCacheRefetch:store.userStore.forcedPromptGenerationCacheRefetch ?? {}},
      userPersonaStore:{personas:[]},
      chatStore:{
        chatInfo:{chat:{id:chat.id,character_id:chat.character_id,user_id:chat.user_id,summary:''}},
        withChatContext:message=>({...message,chat_id:chat.id,character_id:chat.character_id}),
        summaryStore:{autoPaused:true,onChatChanged(){},clearStaleServerCompact(){}}
      },
      chatGenerateInstance:generator,
      isGenerationAttemptCancelled:()=>signal.aborted,
      isDebuggingScript:()=>false,
      injectJanitorRouterConfig(){},
      handleError(){ throw unsupported(); }
    };

    let prepared;
    client.fetchOpenAIProxyGenerate=async response=>{
      current();
      if (prepared || !response?.ok || response.headers.get('x-proxy-mode')==='server' ||
          !/^application\/json\b/i.test(response.headers.get('content-type') || '')) throw unsupported();
      prepared=characterContext(await response.json(),instruction);
      // The isolated iterator has no reply to stream. Only Lens will call the chat model.
      return new Response(null,{status:204});
    };
    const abort=()=>client.abort('explicit_stop');
    signal.addEventListener('abort',abort,{once:true});
    try {
      current();
      // NEW compares the supplied text with the last main turn. Give it
      // just the same one-off instruction in both places, never the history.
      const task=scope.chatStore.withChatContext({
        is_main:true,is_bot:false,message:'Describe the character’s physical appearance.'
      });
      const stream=await live.getStreamingGenerateResponse.call(scope,
        'NEW',0,chat.id,chat.character_id,[task],task.message);
      current();
      if (!stream?.next) throw unsupported();
      const result=await stream.next();
      if (!result.done || !prepared) {
        abort();
        await stream.return?.();
        throw unsupported();
      }
    } catch {
      if (signal.aborted) throw signal.reason;
      throw unsupported();
    } finally { signal.removeEventListener('abort',abort); }
    current();
    return prepared;
  }
  return {supported,prepare};
})();
