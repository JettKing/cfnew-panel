import test from 'node:test';
import assert from 'node:assert/strict';
import { clearRdapCache, lookupRegisteredCountries, lookupRegisteredCountry, parseIpAddress } from '../rdap.mjs';

const json = data => new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });

const bootstrap4 = {
  services: [
    [['104.0.0.0/8', '203.0.0.0/8'], ['https://rdap.arin.test']],
    [['104.16.0.0/16'], ['https://rdap.apnic.test']],
  ],
};
const bootstrap6 = {
  services: [
    [['2606:4700::/32'], ['https://rdap.ripe.test']],
  ],
};

function mockFetch(calls = []) {
  return async url => {
    const text = String(url);
    calls.push(text);
    if (text.includes('ipv4.json')) return json(bootstrap4);
    if (text.includes('ipv6.json')) return json(bootstrap6);
    if (text.includes('rdap.apnic.test/ip/104.16.1.1')) return json({ country: 'AU', name: 'TESTNET-APNIC', handle: 'TESTNET' });
    if (text.includes('rdap.arin.test/ip/104.20.0.1')) {
      return json({
        name: 'TESTNET-ARIN',
        handle: 'TESTNET',
        entities: [{
          vcardArray: ['vcard', [
            ['fn', {}, 'text', 'Test Org'],
            ['adr', { label: '101 Townsend Street\nSan Francisco\nCA\n94107\nUnited States' }, 'text', ['', '', '', '', '', '', '']],
          ]],
        }],
      });
    }
    if (text.includes('rdap.ripe.test/ip/2606')) return json({ country: 'JP', name: 'TESTNET-RIPE' });
    return new Response('not found', { status: 404 });
  };
}

test('IPv4/IPv6 地址解析与 CIDR 选择', () => {
  assert.equal(parseIpAddress('104.16.1.1').version, 4);
  assert.equal(parseIpAddress('2606:4700::1111').version, 6);
  assert.equal(parseIpAddress('2606:4700::1111').value, 0x26064700000000000000000000001111n);
  assert.equal(parseIpAddress('::ffff:1.2.3.4').value, 0xffff01020304n);
  assert.equal(parseIpAddress('not-an-ip'), null);
});

test('最长前缀选择 RIR，并解析顶层 country', async () => {
  clearRdapCache();
  const calls = [];
  const result = await lookupRegisteredCountry('104.16.1.1', { fetch: mockFetch(calls) });
  assert.equal(result.registered, 'AU');
  assert.equal(result.registeredName, '澳大利亚');
  assert.equal(result.registeredFlag, '🇦🇺');
  assert.equal(result.registry, 'rdap.apnic.test');
  assert.equal(result.network, 'TESTNET-APNIC');
  assert.ok(calls.some(url => url.includes('rdap.apnic.test')), '应使用更长前缀的 APNIC');
  assert.ok(!calls.some(url => url.includes('rdap.arin.test/ip/104.16.1.1')), '不应使用 /8 的 ARIN');
});

test('ARIN 无顶层 country 时从 vcard 地址末行识别', async () => {
  clearRdapCache();
  const result = await lookupRegisteredCountry('104.20.0.1', { fetch: mockFetch() });
  assert.equal(result.registered, 'US');
  assert.equal(result.registeredName, '美国');
  assert.equal(result.registry, 'rdap.arin.test');
});

test('IPv6 查询使用 v6 bootstrap', async () => {
  clearRdapCache();
  const result = await lookupRegisteredCountry('2606:4700::1111', { fetch: mockFetch() });
  assert.equal(result.registered, 'JP');
  assert.equal(result.registeredFlag, '🇯🇵');
  assert.equal(result.registry, 'rdap.ripe.test');
});

test('查询结果缓存，批量查询保持顺序并隔离错误', async () => {
  clearRdapCache();
  const calls = [];
  const fetch = mockFetch(calls);
  const first = await lookupRegisteredCountry('104.16.1.1', { fetch });
  const count = calls.length;
  const second = await lookupRegisteredCountry('104.16.1.1', { fetch });
  assert.deepEqual(second, first);
  assert.equal(calls.length, count, '第二次应命中缓存');

  const results = await lookupRegisteredCountries(['104.16.1.1', '203.0.113.1', '104.20.0.1'], { fetch });
  assert.equal(results.length, 3);
  assert.equal(results[0].registered, 'AU');
  assert.equal(results[1].address, '203.0.113.1');
  assert.match(results[1].error, /404/);
  assert.equal(results[2].registered, 'US');
});
