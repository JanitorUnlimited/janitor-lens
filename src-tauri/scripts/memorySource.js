// The site owns the active branch, the selected connection and the plain
// summary. Keep its private UI details here, outside the local journal.
const lensMemorySource = (() => {
  const tr = typeof lensT === 'function' ? lensT : text=>text;
  function locate(zone,chat) {
    const key = Object.keys(zone).find(k=>k.startsWith('__reactFiber$'));
    let node = key && zone[key];
    for (let i=0; node && i<14; i++,node=node.return) {
      const store = node.memoizedProps?.summaryStore || node.memoizedProps?.chatStore?.summaryStore;
      if (store && String(store.chatStore?.chatInfo?.chat?.id) === chat &&
          typeof store.snapshotMemory === 'function' && typeof store.updateSummary === 'function' &&
          typeof store.saveSummary === 'function' && typeof store.restoreMemory === 'function' &&
          Array.isArray(store.messagesToConsider)) return new Source(store,chat);
    }
  }

  // The Memory tab need not be open when Janitor confirms a history change.
  // Only accept the existing store for this chat and its normal save API.
  function current(chat) {
    for (const selector of ['[class*="_docsZone_"]','[class*="_docsMemoryActions_"]','[data-chat-header]',
      '[class*="_messageDisplayWrapper_"]','[class*="_botChoicesSlider_"]','textarea']) {
      const node=document.querySelector(selector);
      const found=node && locate(node,chat);
      if (found?.current()) return found;
    }
  }

  function snapshot(chat) {
    return {text:chat.summary ?? '',through:chat.summary_chat_id ? String(chat.summary_chat_id) : null};
  }
  function same(a,b) { return a.text === b.text && a.through === b.through; }
  function checkedId(id) {
    const value = Number(id);
    if (!Number.isSafeInteger(value) || value<1) throw new Error(tr('Wait for the messages to finish saving, then reopen Memory.'));
    return value;
  }

  // Read only final text from the provider. Some proxies stream even when
  // stream:false is set. Never include a reasoning field or unfinished result.
  async function completion(response,task='Memory generation') {
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(tr(task)+tr(' failed (HTTP ')+response.status+tr('). Check your proxy and model.'));
    }
    const invalid = () => new Error(task==='Memory generation' ? tr('Incomplete memory response. Check the model and try again.') :
      tr('Incomplete image prompt. Check the model and try again.'));
    const raw = await response.text();
    const streaming = /^data:/m.test(raw);
    const chunks = streaming ? raw.split(/\r?\n/).filter(s=>s.startsWith('data:')).map(s=>s.slice(5).trim()) : [raw];
    let text = '', finished = false;
    for (const chunk of chunks) {
      if (chunk === '[DONE]') { finished = true; break; }
      let data;
      try { data = JSON.parse(chunk); } catch { throw invalid(); }
      if (data?.error) throw invalid();
      const choice = data?.choices?.[0];
      if (!choice && streaming && data?.usage) continue;
      if (!choice || (choice.finish_reason && choice.finish_reason !== 'stop')) throw invalid();
      if (choice.finish_reason === 'stop') finished = true;
      const content = (choice.message ?? choice.delta)?.content;
      if (typeof content === 'string') text += content;
      else if (Array.isArray(content)) text += content.filter(p=>p.type === 'text').map(p=>p.text).join('');
    }
    if (!text || (streaming && !finished)) throw invalid();
    return text;
  }

  class Source {
    constructor(store,chat) {
      this.store = store;
      this.chat = chat;
    }
    current() {
      return lensAttachmentChat()?.id === this.chat &&
        String(this.store.chatStore.chatInfo?.chat?.id) === this.chat;
    }
    check() {
      if (!this.current()) throw new Error(tr('The active chat changed.'));
      if (this.busy) throw new Error(tr('Wait for the current generation to finish.'));
    }
    get busy() {
      return !!(this.store.isGeneratingSummary || this.store.lastCompact?.status === 'compacting' ||
        this.store.chatStore.generationStore?.isGenerationProcessing);
    }
    read() { return snapshot(this.store.snapshotMemory()); }

    // Janitor can have a conversation ready before its history response was
    // observed. Supply only the missing exclusion keys to the request filter.
    exclusionRows(ids) {
      if (!this.current()) return [];
      const store=this.store.chatStore.messagesStore;
      const history=store?.messages;
      const result=[];
      for (const entry of Array.isArray(history) ? history : this.store.messagesToConsider) {
        const index=entry===history?.at(-1) ? store?.lastMessageIndex : store?.selectedFirstMessageIndex;
        const m=Array.isArray(entry) ? entry[index] : entry;
        if (!m || !ids.has(String(m.id)) || typeof m.message!=='string' || m.deleted || m.is_deleted ||
            m.is_system || (m.chat_id!=null && String(m.chat_id)!==this.chat)) continue;
        result.push({id:String(m.id),role:typeof m.is_bot==='boolean' ? (m.is_bot?'assistant':'user') : null,text:m.message});
      }
      return result;
    }

    // Use the same selected alternative and order as Janitor's own summary.
    // The visible DOM is virtualized, and the HTTP index includes alternatives.
    turns(archived=false) {
      const prefs = lensContext.read(this.chat);
      lensContext.ensureResolved?.(prefs);
      const {excluded} = prefs;
      const rows = [], seen = new Set();
      const {character,chat,personas} = this.store.chatStore.chatInfo;
      const bot = lensCharacterName(character ?? chat.character);
      const names = new Map((personas || []).map(p=>[String(p.id),p.name]));
      // The summary queue can omit turns that Janitor has already covered.
      // Rewrites need the original, loaded messages on this branch.
      const store = this.store.chatStore.messagesStore;
      const history = store?.messages;
      const messages = archived && Array.isArray(history) ? history : this.store.messagesToConsider;
      const tail = history?.at(-1);
      const selected = Array.isArray(tail) ? tail[store.lastMessageIndex] : null;
      for (const entry of messages) {
        const m = Array.isArray(entry) ? entry[entry===tail ? store.lastMessageIndex : store?.selectedFirstMessageIndex] : entry;
        if (!m || m.deleted || m.is_deleted || m.is_system || excluded.has(String(m.id))) continue;
        if (m.is_main === false && !Array.isArray(entry) && String(m.id)!==String(selected?.id)) continue;
        const id = String(checkedId(m.id));
        if (m.chat_id != null && String(m.chat_id) !== this.chat) throw new Error(tr('Reopen Memory in this chat.'));
        if (seen.has(id) || typeof m.message !== 'string') throw new Error(tr('Reload the chat to refresh its history.'));
        seen.add(id);
        // Never retroactively apply the current persona to older turns.
        const speaker = m.is_bot ? bot : names.get(String(m.persona_id ?? m.metadata?.persona_id));
        rows.push({id,role:m.is_bot ? 'assistant' : 'user',text:m.message,
          speaker:typeof speaker === 'string' ? speaker.slice(0,128) : undefined});
      }
      return rows;
    }
    sceneTurns(event) {
      const rows = this.turns(true);
      const start = rows.findIndex(row=>row.id === event.from);
      const end = rows.findIndex(row=>row.id === event.to);
      if (start<0 || end<start) {
        throw new Error(tr('Could not find the original scene. Load its messages, select the saved reply and check exclusions before retrying.'));
      }
      return rows.slice(start,end+1);
    }
    profile() {
      const config = this.store.userStore?.config;
      if (typeof lensModelRoutes!=='undefined') {
        return new lensModelRoutes.Routes(this.chat,config).memory();
      }
      if (config?.api !== 'openai' || config.open_ai_mode !== 'proxy') return;
      if (config.selectedProxyConfigId && Array.isArray(config.proxyConfigurations)) {
        return config.proxyConfigurations.find(p=>p.id === config.selectedProxyConfigId);
      }
      return {apiUrl:config.open_ai_reverse_proxy,model:config.openAiModel,apiKey:config.reverseProxyKey};
    }
    get model() {
      const profile = this.profile();
      return profile?.apiUrl && typeof profile.model === 'string' ? profile.model.trim() : '';
    }
    requester() {
      const profile = this.profile();
      if (!profile?.model) throw new Error(tr('Check the memory model in Lens Settings → Models.'));
      const target = {url:profile.apiUrl,model:profile.model.trim(),key:profile.apiKey?.trim()};
      const options = profile.custom ? null : lensTransport();
      return async ({messages,signal})=>{
        this.check();
        const current = this.profile();
        if (current?.id!==profile.id || current?.model?.trim() !== target.model || current?.apiUrl !== target.url ||
            current?.apiKey?.trim() !== target.key) throw new Error(tr('The selected connection changed. Try again.'));
        const response = await lensBridge.memory(target,messages,signal,options);
        return completion(response);
      };
    }

    // Re-read before overwriting a summary that another client might have edited.
    async remote() {
      this.check();
      const result = await this.store.settingsStore.endpoints.api.chat.view({urlParams:{chatId:this.chat}});
      this.check();
      const chat = result?.chat;
      if (String(chat?.id) !== this.chat || !('summary' in chat)) throw new Error(tr('Could not verify the current summary.'));
      const remote = snapshot(chat);
      // Another tab may already have saved the same recap. Update the site's
      // in-memory copy too, without writing the summary a second time.
      if (!same(remote,this.read()) && this.store.refreshMemoryFromServer) {
        await this.store.refreshMemoryFromServer();
        this.check();
        if (!same(remote,this.read())) throw new Error(tr('Reopen the chat to check the latest summary.'));
      }
      return remote;
    }
    async write(expected,target) {
      this.check();
      const store = this.store, before = store.snapshotMemory();
      if (!same(snapshot(before),expected)) throw new Error(tr('The chat changed during save. Reopen Memory before retrying.'));
      const id = target.through ? checkedId(target.through) : null;
      let saved = false;
      try {
        store.updateSummary(target.text);
        saved = await store.saveSummary({summaryChatId:id,allowEmpty:true,silent:true});
        return saved;
      } finally {
        if (!saved && this.current() && this.read().text === target.text) store.restoreMemory(before);
      }
    }
  }
  return {locate,current,same,completion};
})();
