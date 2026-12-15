import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COLO_COUNTRIES,
  coloInfo,
  countryCodeFromName,
  countryInfo,
  dualCountryPrefix,
  flagOf,
  joinCountrySuffix,
  normalizeCountry,
  splitCountrySuffix,
} from '../geo.mjs';

test('国家代码、旗帜和中文名称', () => {
  assert.equal(normalizeCountry('hk'), 'HK');
  assert.equal(normalizeCountry('XX'), '');
  assert.equal(flagOf('HK'), '🇭🇰');
  assert.equal(flagOf('jp'), '🇯🇵');
  assert.equal(countryInfo('HK').name, '香港');
  assert.equal(countryInfo('US').name, '美国');
  assert.equal(countryInfo('XX'), null);
});

test('Cloudflare 机房映射到正确国家', () => {
  assert.equal(coloInfo('HKG').cc, 'HK');
  assert.equal(coloInfo('NRT').cc, 'JP');
  assert.equal(coloInfo('LAX').cc, 'US');
  assert.equal(coloInfo('AMS').cc, 'NL');
  assert.equal(COLO_COUNTRIES.HKG, 'HK');
  assert.equal(COLO_COUNTRIES.NRT, 'JP');
  assert.equal(coloInfo('XXX'), null);
});

test('备注末尾国家标注只剥离合法两位代码', () => {
  assert.deepEqual(splitCountrySuffix('香港节点 [HK]'), { name: '香港节点', country: 'HK' });
  assert.deepEqual(splitCountrySuffix('日本节点 [jp]'), { name: '日本节点', country: 'JP' });
  assert.deepEqual(splitCountrySuffix('普通节点'), { name: '普通节点', country: '' });
  assert.deepEqual(splitCountrySuffix('普通节点 [XX]'), { name: '普通节点 [XX]', country: '' });
  assert.equal(joinCountrySuffix('节点 [JP]', 'HK'), '节点 [HK]');
  assert.equal(joinCountrySuffix('节点', ''), '节点');
});

test('双国家前缀同国单旗、跨国箭头', () => {
  assert.equal(dualCountryPrefix('HK', 'JP'), '🇭🇰→🇯🇵 ');
  assert.equal(dualCountryPrefix('JP', 'JP'), '🇯🇵 ');
  assert.equal(dualCountryPrefix('', 'JP'), '');
  assert.equal(dualCountryPrefix('HK', ''), '');
});

test('RDAP 地址标签里的国家名可反查代码', () => {
  assert.equal(countryCodeFromName('United States'), 'US');
  assert.equal(countryCodeFromName('GERMANY'), 'DE');
  assert.equal(countryCodeFromName('101 Townsend Street, San Francisco, CA, 94107, United States'), 'US');
  assert.equal(countryCodeFromName('PO Box 3646 | South Brisbane, QLD 4101 | Australia'), 'AU');
  assert.equal(countryCodeFromName('Hong Kong'), 'HK');
  assert.equal(countryCodeFromName(''), '');
});
