import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createSubscriptionEngine } from '../engine.mjs';

const uuid = '351c9981-04b6-4103-aa4b-864aa9c91469';
const base = {
  epd: 'no', epi: 'yes', egi: 'no', ena: 'no', ev: 'yes', et: 'no', ex: 'no',
  yx: '104.16.1.1:443#验证节点 [HK]',
  p: '1.1.1.1:443 [JP]',
};

async function names(overrides = {}, options = {}, query = '') {
  const engine = createSubscriptionEngine({ ...base, ...overrides }, uuid, options);
  const response = await engine.subscribe(new Request('https://worker.example/' + uuid + '/sub?target=base64' + query));
  assert.equal(response.status, 200);
  const text = Buffer.from(await response.text(), 'base64').toString('utf8');
  return text.trim().split('\n').map(link => decodeURIComponent(new URL(link).hash.slice(1)));
}

async function panel(overrides = {}, options = {}) {
  const engine = createSubscriptionEngine({ ...base, ...overrides }, uuid, options);
  const response = await engine.render(new Request('https://worker.example/' + uuid));
  assert.equal(response.status, 200);
  return response.text();
}

test('默认关闭时节点名保持原样，dc=yes 才加双国家前缀', async () => {
  const plain = await names();
  assert.ok(plain.every(name => name.startsWith('验证节点-')), plain.join(','));
  assert.ok(plain.every(name => !name.includes('🇭🇰')));

  const enabled = await names({}, {}, '&dc=yes');
  assert.ok(enabled.every(name => name.startsWith('🇭🇰→🇯🇵 验证节点-')), enabled.join(','));

  const off = await names({}, { dualCountry: true }, '&dc=no');
  assert.ok(off.every(name => name.startsWith('验证节点-')));
});

test('选项开启后订阅节点带国旗，p 标注不进入节点名', async () => {
  const list = await names({}, { dualCountry: true });
  assert.ok(list.every(name => name.startsWith('🇭🇰→🇯🇵 验证节点-')));
  assert.ok(list.every(name => !name.includes('[JP]')));
});

test('同国入口和落地只显示单旗', async () => {
  const list = await names({ yx: '104.16.1.1:443#东京节点 [JP]' }, { dualCountry: true });
  assert.ok(list.every(name => name.startsWith('🇯🇵 东京节点-')), list.join(','));
});

test('自定义优选域名也保留国家标注', async () => {
  const list = await names({ yx: 'cf.example.com:443#域名节点 [SG]', p: '1.1.1.1:443 [JP]', epd: 'yes' }, { dualCountry: true });
  assert.ok(list.every(name => name.startsWith('🇸🇬→🇯🇵 ')), list.join(','));
});

test('未标注国家时不猜测，节点名保持原样', async () => {
  const list = await names({ yx: '104.16.1.1:443#验证节点', p: '1.1.1.1:443' }, { dualCountry: true });
  assert.ok(list.every(name => name.startsWith('验证节点-')));
});

test('状态卡显示入口、落地与跨国结论', async () => {
  const html = await panel({}, { dualCountry: true });
  assert.match(html, /id="secDualCountry"/);
  assert.match(html, /入口国家：.*🇭🇰 香港 ×1/);
  assert.match(html, /落地国家：.*🇯🇵 日本（p 标注）/);
  assert.match(html, /识别结论：跨国链路/);
  assert.match(html, /id="dualCountryToggle" checked/);
});

test('wk 指定的落地国家优先于 p 标注', async () => {
  const html = await panel({ wk: 'SG', p: '1.1.1.1:443 [JP]' }, { dualCountry: true });
  assert.match(html, /落地国家：.*🇸🇬 新加坡（wk 指定）/);
  assert.match(html, /识别结论：跨国链路/);
});

test('没有落地国家时显示官方直连或待识别', async () => {
  const direct = await panel({ yx: '104.16.1.1:443#验证节点 [HK]', p: '' });
  assert.match(direct, /落地国家：官方直连（无固定落地）/);
  assert.match(direct, /识别结论：落地未指定/);

  const custom = await panel({ yx: '104.16.1.1:443#验证节点 [HK]', p: '1.1.1.1:443' });
  assert.match(custom, /落地国家：待识别 · 自定义 ProxyIP（未标注国家）/);
  assert.match(custom, /识别结论：落地待识别/);
});

test('默认榜单的 colo 可作为入口国家', async () => {
  const html = await panel({ yx: '', p: '', epi: 'yes', egi: 'no', epd: 'no' });
  assert.match(html, /入口国家：.*🇭🇰 香港 ×\d+/);
});

test('双国家 API 返回注册国、广播国与原生判断', async () => {
  process.env.CFNEW_ALLOW_PRIVATE = 'yes';
  const { handlePanel } = await import('../server.mjs');
  const source = await readFile(process.env.CFNEW_TEST_CORE || new URL('../../明文源吗', import.meta.url), 'utf8');
  const worker = (await import('data:text/javascript;base64,' + Buffer.from(source.replace(/import\s*\{\s*connect as ([^}]+)\}\s*from\s*['"]cloudflare:sockets['"];/, (_, name) => 'const ' + name.trim() + ' = () => { throw new Error("此测试不建立代理连接"); };')).toString('base64'))).default;
  const values = new Map([['c', JSON.stringify({ d: '/Admin/Panel', ev: 'yes', et: 'yes', ex: 'yes', ena: 'no', epi: 'yes', epd: 'no', egi: 'no', yx: '104.16.1.1:443#测试 [HK]', p: '1.1.1.1:443 [JP]' })]]);
  const storage = { get: async (key, type) => type === 'json' ? JSON.parse(values.get(key) || 'null') : values.get(key), put: async (key, value) => values.set(key, value) };
  const server = createServer(async (incoming, outgoing) => {
    const chunks = []; for await (const chunk of incoming) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const response = await worker.fetch(new Request('http://127.0.0.1' + incoming.url, { method: incoming.method, ...(body.length ? { body } : {}) }), { u: uuid, C: storage });
    outgoing.writeHead(response.status, Object.fromEntries(response.headers)); outgoing.end(await response.text());
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const host = 'http://127.0.0.1:' + server.address().port;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    const text = String(url);
    if (text.includes('ipv4.json')) return Response.json({ services: [[['104.0.0.0/8'], ['https://rdap.test']]] });
    if (text.includes('rdap.test/ip/104.16.1.1')) return Response.json({ country: 'US', name: 'CLOUDFLARENET' });
    if (text.includes('rdap.test/ip/104.20.0.1')) return Response.json({ country: 'US', name: 'CLOUDFLARENET' });
    return new Response('not found', { status: 404 });
  };
  try {
    const request = items => handlePanel(new Request('https://panel.example/api/preferred/dual-country', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ host, uuid, items }),
    }));
    const response = await request([
      { index: 0, address: '104.16.1.1', colo: 'HKG' },
      { index: 1, address: '104.20.0.1', colo: 'NRT' },
      { index: 2, address: '10.0.0.1', colo: 'HKG' },
    ]);
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.success, true);
    assert.equal(data.results.length, 2, '私网地址应被忽略');
    assert.equal(data.results[0].index, 0);
    assert.equal(data.results[0].registered, 'US');
    assert.equal(data.results[0].registeredName, '美国');
    assert.equal(data.results[0].broadcast, 'HK');
    assert.equal(data.results[0].broadcastName, '香港');
    assert.equal(data.results[0].native, false);
    assert.equal(data.results[1].broadcast, 'JP');
    assert.equal(data.results[1].native, false);

    const bad = await request([{ address: '10.0.0.1', colo: 'HKG' }]);
    assert.equal(bad.status, 400);

    const page = await handlePanel(new Request('https://panel.example/panel?' + new URLSearchParams({ host, uuid }), { headers: { Cookie: 'cfnew-dc=yes' } }));
    assert.equal(page.status, 200);
    const html = await page.text();
    const context = JSON.parse(html.match(/window\.CFNEW=(.*?);window\.CFNEW\.subUrl/)[1]);
    assert.equal(context.dualCountry, true);
    assert.match(context.subPath, /dc=yes/);

    const sub = await handlePanel(new Request('https://panel.example/sub?' + new URLSearchParams({ host, uuid, target: 'base64', dc: 'yes' })));
    assert.equal(sub.status, 200);
    const links = Buffer.from(await sub.text(), 'base64').toString('utf8').trim().split('\n').map(link => new URL(link));
    assert.ok(links.every(link => decodeURIComponent(link.hash.slice(1)).startsWith('🇭🇰→🇯🇵 测试-')));
  } finally {
    globalThis.fetch = originalFetch;
    await new Promise(resolve => server.close(resolve));
  }
});
