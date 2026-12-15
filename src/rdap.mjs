// RDAP 注册国查询：IANA bootstrap 找到对应 RIR，再取 IP 网络的注册国家。
// 只用于面板展示，查询结果在内存里缓存 6 小时，避免重复打扰 RIR。
import { isIP } from 'node:net';
import { countryCodeFromName, countryInfo, normalizeCountry } from './geo.mjs';

const BOOTSTRAP_URLS = {
  4: 'https://data.iana.org/rdap/ipv4.json',
  6: 'https://data.iana.org/rdap/ipv6.json',
};
const CACHE_TTL = 6 * 60 * 60 * 1000;
const BOOTSTRAP_TTL = 24 * 60 * 60 * 1000;
const MAX_CACHE = 512;
const DEFAULT_TIMEOUT = 6000;

const bootstrapCache = new Map();
const bootstrapPending = new Map();
const lookupCache = new Map();

export function clearRdapCache() {
  bootstrapCache.clear();
  bootstrapPending.clear();
  lookupCache.clear();
}

function parseIpv4(text) {
  const parts = text.split('.');
  if (parts.length !== 4) return null;
  let value = 0n;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const number = Number(part);
    if (number > 255) return null;
    value = (value << 8n) | BigInt(number);
  }
  return { version: 4, value };
}

function parseIpv6(text) {
  let value = text.toLowerCase();
  const embedded = value.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (embedded) {
    const v4 = parseIpv4(embedded[1]);
    if (!v4) return null;
    const hex = v4.value.toString(16).padStart(8, '0');
    value = value.slice(0, -embedded[1].length) + hex.slice(0, 4) + ':' + hex.slice(4);
  }
  const pieces = value.split('::');
  if (pieces.length > 2) return null;
  const head = pieces[0] ? pieces[0].split(':').filter(Boolean) : [];
  const tail = pieces.length === 2 && pieces[1] ? pieces[1].split(':').filter(Boolean) : [];
  const missing = 8 - head.length - tail.length;
  if (missing < 0 || (pieces.length === 1 && missing !== 0)) return null;
  const groups = [...head, ...Array(missing).fill('0'), ...tail];
  if (groups.length !== 8) return null;
  let result = 0n;
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
    result = (result << 16n) | BigInt(parseInt(group, 16));
  }
  return { version: 6, value: result };
}

export function parseIpAddress(value) {
  const text = String(value == null ? '' : value).trim().replace(/^\[|\]$/g, '');
  const version = isIP(text);
  if (version === 4) return parseIpv4(text);
  if (version === 6) return parseIpv6(text);
  return null;
}

function parseCidr(value) {
  const text = String(value || '').trim();
  const [address, lengthText] = text.split('/');
  const ip = parseIpAddress(address);
  const length = Number(lengthText);
  if (!ip || !Number.isInteger(length)) return null;
  const max = ip.version === 4 ? 32 : 128;
  if (length < 0 || length > max) return null;
  return { version: ip.version, value: ip.value, length };
}

function contains(service, ip) {
  if (!service || !ip || service.version !== ip.version) return false;
  const shift = BigInt((ip.version === 4 ? 32 : 128) - service.length);
  return (service.value >> shift) === (ip.value >> shift);
}

async function loadBootstrap(version, fetchImpl, timeout) {
  const cached = bootstrapCache.get(version);
  if (cached && cached.expires > Date.now()) return cached.services;
  if (bootstrapPending.has(version)) return bootstrapPending.get(version);
  const pending = (async () => {
    const response = await fetchImpl(BOOTSTRAP_URLS[version], {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeout),
    });
    if (!response.ok) throw new Error('RDAP bootstrap 读取失败（HTTP ' + response.status + '）');
    const data = await response.json();
    if (!Array.isArray(data?.services)) throw new Error('RDAP bootstrap 格式无效');
    const services = [];
    for (const entry of data.services) {
      if (!Array.isArray(entry) || entry.length < 2) continue;
      const [cidrs, urls] = entry;
      if (!Array.isArray(cidrs) || !Array.isArray(urls) || !urls.length) continue;
      let base;
      try {
        const url = new URL(String(urls[0]));
        if (!['https:', 'http:'].includes(url.protocol)) continue;
        base = url.toString().replace(/\/+$/, '');
      } catch {
        continue;
      }
      for (const cidr of cidrs) {
        const parsed = parseCidr(cidr);
        if (parsed) services.push({ ...parsed, base });
      }
    }
    services.sort((left, right) => right.length - left.length);
    bootstrapCache.set(version, { expires: Date.now() + BOOTSTRAP_TTL, services });
    return services;
  })().finally(() => bootstrapPending.delete(version));
  bootstrapPending.set(version, pending);
  return pending;
}

function countryFromVcard(vcard) {
  if (!Array.isArray(vcard) || !Array.isArray(vcard[1])) return '';
  for (const field of vcard[1]) {
    if (!Array.isArray(field) || field[0] !== 'adr') continue;
    const label = field[1] && typeof field[1] === 'object' ? field[1].label : '';
    if (label) {
      for (const line of String(label).split(/\r?\n/).reverse()) {
        const code = countryCodeFromName(line);
        if (code) return code;
      }
    }
    const values = Array.isArray(field[3]) ? field[3] : [];
    const countryField = values[6];
    if (countryField) {
      const code = countryCodeFromName(Array.isArray(countryField) ? countryField.filter(Boolean).join(' ') : countryField);
      if (code) return code;
    }
    for (let index = values.length - 1; index >= 0; index--) {
      if (index === 4) continue; // vCard ADR 的第 5 项是省/州，不能当国家码。
      const item = values[index];
      const text = Array.isArray(item) ? item.filter(Boolean).join(' ') : String(item || '');
      const code = countryCodeFromName(text);
      if (code) return code;
    }
  }
  return '';
}

function countryFromEntity(entity) {
  if (!entity || typeof entity !== 'object') return '';
  const code = countryFromVcard(entity.vcardArray);
  if (code) return code;
  for (const child of entity.entities || []) {
    const nested = countryFromEntity(child);
    if (nested) return nested;
  }
  return '';
}

function extractCountry(data) {
  const direct = normalizeCountry(data?.country);
  if (direct) return direct;
  for (const entity of data?.entities || []) {
    const code = countryFromEntity(entity);
    if (code) return code;
  }
  return '';
}

export async function lookupRegisteredCountry(address, options = {}) {
  const fetchImpl = options.fetch || globalThis.fetch;
  const timeout = Number(options.timeout) || DEFAULT_TIMEOUT;
  const ip = parseIpAddress(address);
  if (!ip) throw new Error('IP 地址格式无效');
  const key = String(address).trim().replace(/^\[|\]$/g, '');
  const cached = lookupCache.get(key);
  if (cached && cached.expires > Date.now()) return cached.value;
  const services = await loadBootstrap(ip.version, fetchImpl, timeout);
  const service = services.find(item => contains(item, ip));
  if (!service) throw new Error('没有找到该 IP 的 RDAP 服务');
  const response = await fetchImpl(service.base + '/ip/' + encodeURIComponent(key), {
    headers: { Accept: 'application/rdap+json, application/json' },
    signal: AbortSignal.timeout(timeout),
  });
  if (!response.ok) throw new Error('RDAP 查询失败（HTTP ' + response.status + '）');
  const data = await response.json();
  const registered = extractCountry(data);
  const info = countryInfo(registered);
  let registry = '';
  try { registry = new URL(service.base).hostname; } catch {}
  const value = {
    address: key,
    registered,
    registeredName: info?.name || '',
    registeredFlag: info?.flag || '',
    registry,
    network: String(data?.name || data?.handle || ''),
  };
  lookupCache.set(key, { expires: Date.now() + CACHE_TTL, value });
  if (lookupCache.size > MAX_CACHE) lookupCache.delete(lookupCache.keys().next().value);
  return value;
}

export async function lookupRegisteredCountries(addresses, options = {}) {
  const unique = [...new Set((addresses || []).map(value => String(value).trim()).filter(Boolean))];
  const concurrency = Math.max(1, Math.min(Number(options.concurrency) || 4, 8));
  const results = new Map();
  let next = 0;
  async function worker() {
    while (next < unique.length) {
      const address = unique[next++];
      try {
        results.set(address, await lookupRegisteredCountry(address, options));
      } catch (error) {
        results.set(address, { address, registered: '', registeredName: '', registeredFlag: '', registry: '', network: '', error: error.message || '查询失败' });
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, unique.length) }, worker));
  return unique.map(address => results.get(address));
}
