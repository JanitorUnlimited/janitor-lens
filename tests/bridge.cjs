const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const engine = require('./support/browser.cjs');

test('WebKit handles loopback streaming, errors and cancellation without modifying unrelated requests', async t => {
  const browser = await engine.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const url = 'http://127.0.0.1:8765/00000000-0000-4000-8000-000000000001/v1/chat/completions';
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: 'native' }));
  await page.addInitScript({ path: path.resolve(__dirname, '../src-tauri/scripts/bridge.js') });
  await page.addInitScript(() => {
    window.__TAURI__ = { core: {
      Channel: class { constructor(f) { this.send = f } },
      async invoke(action, args) {
        if (action === 'lens_cancel') { window.cancelled = args.id; return; }
        if (action !== 'lens_fetch') throw Error('Wrong command');
        const { body, channel } = args;
        window.forwarded = args;
        if (body === 'bad-url') throw 'Invalid URL';
        if (body === 'pause') {
          window.started();
          return new Promise(() => {});
        }
        channel.send({ status: body === 'error' ? 401 : 200, contentType: 'text/event-stream' });
        const bytes = new TextEncoder().encode('data: 👋 Hello\n\n');
        // Split a multibyte character between frames.
        channel.send({ data: btoa(String.fromCharCode(...bytes.slice(0, 7))) });
        channel.send({ data: btoa(String.fromCharCode(...bytes.slice(7))) });
        channel.send({ done: true });
      }
    }};
  });
  await page.goto('https://janitorai.com/chats/test');
  assert.equal(await page.evaluate(async () => (await fetch('/other')).text()), 'native');
  const response = await page.evaluate(async url => {
    const req = new Request(url, { method: 'POST', headers: { Authorization: 'Bearer test', Cookie: 'skip' }, body: '{}' });
    const res = await fetch(req);
    return [res.status, res.headers.get('content-type'), await res.text(), forwarded.authorization, forwarded.body, forwarded.url];
  }, url);
  assert.deepEqual(response, [200, 'text/event-stream', 'data: 👋 Hello\n\n', 'Bearer test', '{}', url]);
  assert.equal(await page.evaluate(async url => (await fetch(url, { method: 'POST', body: 'error' })).status, url), 401);
  assert.equal(await page.evaluate(url => fetch(url, { method: 'POST', body: 'bad-url' }).catch(e => e.message), url), 'Invalid URL');
  const aborted = await page.evaluate(async url => {
    const ctrl = new AbortController();
    const started = new Promise(resolve => window.started = resolve);
    const req = fetch(url, { method: 'POST', body: 'pause', signal: ctrl.signal }).catch(e => e.name);
    await started;
    ctrl.abort();
    return [await req, window.cancelled === forwarded.id, forwarded.body];
  }, url);
  assert.deepEqual(aborted, ['AbortError', true, 'pause']);
});

test('only the matching provider uses Lens and an error never retries the POST', async t => {
  const browser = await engine.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const provider = 'https://api.rout.my/v1/chat/completions';
  const requests = [];
  await page.route('**/*', route => {
    const req = route.request();
    if (req.method() === 'POST') requests.push(req.url());
    return route.fulfill({ contentType: 'text/html', headers: {
      'access-control-allow-origin': '*', 'access-control-allow-headers': '*',
    }, body: 'native' });
  });
  await page.addInitScript({ path: path.resolve(__dirname, '../src-tauri/scripts/bridge.js') });
  await page.addInitScript(provider => {
    window.actions = [];
    window.__TAURI__ = { core: {
      Channel: class { constructor(f) { this.send = f } },
      async invoke(name, args) {
        actions.push([name, args.url]);
        if (name === 'provider_matches') {
          if (Object.keys(args).length !== 1) throw Error('Only the URL is needed for matching');
          return args.url === provider;
        }
        if (name !== 'lens_fetch') throw Error('Unexpected action');
        if (args.body === 'fail') throw 'Provider unreachable';
        if (args.authorization !== 'Bearer dummy') throw Error('Not forwarded');
        args.channel.send({ status: 401, contentType: 'application/json' });
        args.channel.send({ data: btoa('{"error":{"message":"Invalid API key"}}') });
        args.channel.send({ done: true });
      },
    }};
  }, provider);
  await page.goto('https://janitorai.com/chats/test');
  const outcomes = await page.evaluate(async provider => {
    const res = await fetch(provider, { method:'POST', headers:{ Authorization:'Bearer dummy' }, body:'{}' });
    const another = await fetch('https://example.com/v1/chat/completions', {method:'POST', body:'other'});
    const failure = await fetch(provider, {method:'POST', body:'fail'}).catch(e=>e.message);
    return [res.status, (await res.json()).error.message, await another.text(), failure, actions.filter(a => a[0]==='lens_fetch').length];
  }, provider);
  assert.deepEqual(outcomes, [401, 'Invalid API key', 'native', 'Provider unreachable', 2]);
  assert.deepEqual(requests, ['https://example.com/v1/chat/completions']);
});

test('base URLs use the active Janitor profile while the site keeps its own requests', async t => {
  const browser = await engine.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route('**/*', route => route.fulfill({ body: 'site' }));
  await page.addInitScript({ path: path.resolve(__dirname, '../src-tauri/scripts/bridge.js') });
  await page.addInitScript(() => {
    window.__TAURI__ = { core: {
      Channel: class { constructor(f) { this.send = f } },
      async invoke(action, args) {
        if (action === 'provider_matches') return true;
        if (action !== 'lens_fetch') throw Error(action);
        args.channel.send({ status: 200, contentType: 'text/plain' });
        args.channel.send({ data: btoa(args.url + ' ' + args.authorization) });
        args.channel.send({ done: true });
      }
    }};
  });
  await page.goto('https://janitorai.com/chats/test');
  const addresses = ['https://openrouter.ai/api/v1/', 'https://api.rout.my/v1', 'https://api.deepseek.com'];
  const actual = await page.evaluate(list => Promise.all(list.map(async (url, i) => {
    const response = await fetch(url, {method:'POST', body:'{}', headers:{Authorization:'Bearer ' + i}});
    return response.text();
  })), addresses);
  assert.deepEqual(actual, addresses.map((url, i) => url + (i === 2 ? '/' : '') + ' Bearer ' + i));
  assert.equal(await page.evaluate(async () =>
    (await fetch('https://janitorai.com/api/v1', {method:'POST'})).text()), 'site');
});

test('provider and loopback requests keep the original chat across navigation', async t => {
  const browser = await engine.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const provider = 'https://api.rout.my/v1/chat/completions';
  const local = 'http://127.0.0.1:8765/00000000-0000-4000-8000-000000000001/v1';
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<title>First chat</title>' }));
  await page.addInitScript({ path: path.resolve(__dirname, '../src-tauri/scripts/bridge.js') });
  await page.goto('https://janitorai.com/chats/first');
  const requests = await page.evaluate(async ([provider, local]) => {
    const forwarded = [];
    window.lensAttachmentChat = () => ({ id: location.pathname.split('/').pop(), title: document.title });
    window.__TAURI__ = { core: {
      Channel: class { constructor(f) { this.send = f } },
      async invoke(action, args) {
        if (action === 'provider_matches') {
          if (Object.keys(args).length !== 1 || args.url !== provider) throw Error('Unexpected match arguments');
          return true;
        }
        if (action !== 'lens_fetch') throw Error(action);
        forwarded.push({ url: args.url, body: args.body, chat: args.chat });
        args.channel.send({ status: 204, contentType: 'text/plain' });
        args.channel.send({ done: true });
      }
    }};
    const send = url => fetch(url, { method: 'POST', body: '{"messages":[]}' });
    const remote = send(provider);
    history.pushState({}, '', '/chats/second');
    document.title = 'Second chat';
    const loopback = send(local);
    history.pushState({}, '', '/chats/third');
    document.title = 'Third chat';
    await Promise.all([remote, loopback]);
    return forwarded;
  }, [provider, local]);
  assert.equal(requests.length, 2);
  assert.deepEqual(requests.find(r => r.url === provider), {
    url: provider, body: '{"messages":[]}', chat: { id: 'first', title: 'First chat' },
  });
  assert.deepEqual(requests.find(r => r.url === local), {
    url: local, body: '{"messages":[]}', chat: { id: 'second', title: 'Second chat' },
  });
});
