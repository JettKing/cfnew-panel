// 国家/地区元数据与 Cloudflare 机房国家映射。
// colo 数据来自 byJoey/cfnew-ipdb（MIT），只保留面板需要的 cc/city/country 字段。
import coloData from './geo/colos.json' with { type: 'json' };

const COLO_DATA = coloData.colos || {};

// ISO 3166-1 alpha-2。Intl.DisplayNames 负责本地化名称，这里只需要代码表。
const ISO_CODES = `AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW`.split(' ');

// 面板里常见地区的简短中文名，避免 Intl 返回“中国香港特别行政区”这类长名称。
const ZH_OVERRIDES = {
  HK: '香港', MO: '澳门', TW: '台湾', CN: '中国', US: '美国', GB: '英国', KR: '韩国',
  KP: '朝鲜', RU: '俄罗斯', AE: '阿联酋', CD: '刚果（金）', CG: '刚果（布）', CI: '科特迪瓦',
  CZ: '捷克', TL: '东帝汶', VN: '越南', LA: '老挝', SY: '叙利亚', IR: '伊朗', BO: '玻利维亚',
  VE: '委内瑞拉', TZ: '坦桑尼亚', MD: '摩尔多瓦', MK: '北马其顿', SZ: '斯威士兰', CV: '佛得角',
  BN: '文莱', MM: '缅甸', PS: '巴勒斯坦', VA: '梵蒂冈', DO: '多米尼加',
};

let zhNames;
let enNames;
function displayNames(locale) {
  try {
    if (locale === 'zh') return zhNames ||= new Intl.DisplayNames(['zh-CN'], { type: 'region' });
    return enNames ||= new Intl.DisplayNames(['en'], { type: 'region' });
  } catch {
    return null;
  }
}

function displayName(locale, code) {
  const names = displayNames(locale);
  try { return names?.of(code) || ''; } catch { return ''; }
}

export function normalizeCountry(value) {
  const text = String(value == null ? '' : value).trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(text) || text === 'XX') return '';
  return text === 'UK' ? 'GB' : text;
}

export function flagOf(value) {
  const code = normalizeCountry(value);
  if (!code) return '';
  return String.fromCodePoint(...[...code].map(char => 0x1F1E6 + char.charCodeAt(0) - 65));
}

export function countryInfo(value) {
  const code = normalizeCountry(value);
  if (!code) return null;
  const name = ZH_OVERRIDES[code] || displayName('zh', code) || code;
  const en = displayName('en', code) || code;
  return { code, name, en, flag: flagOf(code) };
}

export function formatCountry(value) {
  const info = countryInfo(value);
  return info ? `${info.flag} ${info.name}`.trim() : '';
}

export function coloInfo(value) {
  const colo = String(value == null ? '' : value).trim().toUpperCase();
  const row = COLO_DATA[colo];
  if (!row) return null;
  const country = countryInfo(row.cc);
  return {
    colo,
    cc: row.cc,
    city: row.city,
    country: row.country,
    name: country?.name || row.country || row.cc,
    flag: country?.flag || flagOf(row.cc),
  };
}

export function coloCountry(value) {
  return coloInfo(value)?.cc || '';
}

export const COLO_COUNTRIES = Object.freeze(Object.fromEntries(
  Object.entries(COLO_DATA).map(([colo, row]) => [colo, row.cc]),
));

// 优选备注末尾的 [HK] / [JP] 标注。只在确实是两位国家码时剥离，避免误伤普通备注。
const COUNTRY_SUFFIX = /\s*\[([A-Za-z]{2})\]\s*$/;

export function splitCountrySuffix(value) {
  const text = String(value == null ? '' : value).trim();
  const match = text.match(COUNTRY_SUFFIX);
  const country = match ? normalizeCountry(match[1]) : '';
  if (!match || !country) return { name: text, country: '' };
  return { name: text.slice(0, match.index).trim(), country };
}

export function joinCountrySuffix(value, country) {
  const code = normalizeCountry(country);
  const base = splitCountrySuffix(value).name;
  return code ? `${base} [${code}]` : base;
}

export function dualCountryPrefix(entry, exit) {
  const from = normalizeCountry(entry);
  const to = normalizeCountry(exit);
  if (!from || !to) return '';
  const fromFlag = flagOf(from);
  const toFlag = flagOf(to);
  if (!fromFlag || !toFlag) return '';
  return from === to ? `${fromFlag} ` : `${fromFlag}→${toFlag} `;
}

// RDAP 的 ARIN 记录没有顶层 country，只能从 vcard 地址末行反查国家名。
// 这里把 Intl 的英文名和常见别名合成一张反向表。
const COUNTRY_ALIASES = {
  'hong kong': 'HK', 'hongkong': 'HK', 'hong kong sar': 'HK', 'hong kong sar china': 'HK',
  'macau': 'MO', 'macao': 'MO', 'macao sar china': 'MO',
  'taiwan': 'TW', 'taiwan province of china': 'TW',
  'south korea': 'KR', 'korea': 'KR', 'republic of korea': 'KR', 'korea republic of': 'KR',
  'united states': 'US', 'united states of america': 'US', 'usa': 'US', 'u.s.a.': 'US', 'us': 'US',
  'united kingdom': 'GB', 'great britain': 'GB', 'uk': 'GB', 'england': 'GB', 'scotland': 'GB', 'wales': 'GB',
  'russia': 'RU', 'russian federation': 'RU', 'vietnam': 'VN', 'viet nam': 'VN',
  'czech republic': 'CZ', 'czechia': 'CZ', 'turkey': 'TR', 'türkiye': 'TR', 'turkiye': 'TR',
  'ivory coast': 'CI', "cote d'ivoire": 'CI', 'côte d’ivoire': 'CI',
  'bolivia': 'BO', 'venezuela': 'VE', 'iran': 'IR', 'syria': 'SY', 'laos': 'LA',
  'brunei': 'BN', 'cape verde': 'CV', 'swaziland': 'SZ', 'macedonia': 'MK',
  'moldova': 'MD', 'tanzania': 'TZ', 'mauritius': 'MU', 'reunion': 'RE',
  'netherlands': 'NL', 'holland': 'NL', 'germany': 'DE', 'deutschland': 'DE',
};

function normalizeName(value) {
  return String(value == null ? '' : value)
    .toLowerCase()
    .replace(/[(),]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

let nameMap;
function countryNameMap() {
  if (nameMap) return nameMap;
  nameMap = new Map();
  for (const code of ISO_CODES) {
    const info = countryInfo(code);
    if (!info) continue;
    for (const name of [info.en, info.name]) {
      const key = normalizeName(name);
      if (key) nameMap.set(key, code);
    }
  }
  for (const [name, code] of Object.entries(COUNTRY_ALIASES)) nameMap.set(normalizeName(name), code);
  return nameMap;
}

export function countryCodeFromName(value) {
  const text = String(value == null ? '' : value).trim();
  if (!text) return '';
  const direct = normalizeCountry(text);
  if (direct) return direct;
  const map = countryNameMap();
  const candidates = [text];
  for (const part of text.split(/[|,]/)) candidates.push(part);
  const words = text.split(/\s+/);
  if (words.length > 1) candidates.push(words.slice(-2).join(' '), words.at(-1));
  for (const candidate of candidates) {
    const code = map.get(normalizeName(candidate));
    if (code) return code;
  }
  return '';
}

export { ISO_CODES };
