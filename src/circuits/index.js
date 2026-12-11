// 赛道注册表：只放轻量的元信息（名称、公里数、界面文案），不引入任何三维或地图数据。
// 场景与地图数据按赛道分模块，选中后动态加载。
//
// 启动时选哪条赛道：
//   1. 网址指定赛道时优先使用网址（分享链接用）；
//   2. 否则读上次退出时记住的赛道（同一浏览器 = 同一用户）；
//   3. 都没有（第一次来）→ 上海。
// 切换赛道后更新当前状态和上次访问记录，供分享和下次启动使用。

import { prefetchCircuitAssets } from '../engine/circuit-data.js';

const KEY = 'sic-circuit';

// 按当年 F1 赛历顺序排列：墨尔本 -> 上海 -> 铃鹿 -> 蒙特卡洛 -> 斯皮尔伯格 -> 银石 -> 蒙扎 -> 新加坡 -> 拉斯维加斯
export const CIRCUITS = [
  {
    id: 'au',
    name: '墨尔本阿尔伯特公园赛道', nameEn: 'Albert Park Grand Prix Circuit',
    short: '墨尔本赛道', shortEn: 'Albert Park',
    city: '墨尔本', cityEn: 'Melbourne', gp: '澳大利亚大奖赛', gpEn: 'Australian Grand Prix',
    km: '5.278', turns: 14, hasStands: true, hasSeats: true, passDays: 4,
    load: () => (prefetchCircuitAssets('au'), import('./melbourne.js')),
    dict: {
      title: ['墨尔本阿尔伯特公园赛道 · Albert Park Grand Prix Circuit', 'Albert Park Grand Prix Circuit · Formula 1 Australian Grand Prix'],
      brandName: ['墨尔本阿尔伯特公园赛道', 'Albert Park Grand Prix Circuit'],
      brandShort: ['墨尔本赛道', 'Melbourne'],
      brandSub: ['Albert Park Circuit · 5.278 km · 14 弯', '阿尔伯特公园赛道 · 5.278 km · 14 turns'],
      splashSub: ['FORMULA 1 · 澳大利亚大奖赛', 'FORMULA 1 · AUSTRALIAN GRAND PRIX'],
      listSub: ['2026 四日票 · 澳元', '2026 4-day pass · AUD'],
      footnote: [
        '票价：2026 澳大利亚大奖赛公开 4 日套票参考价（澳元）。台体、顶棚与排座为示意。<br/>地图数据 © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> 贡献者',
        'Prices: published 2026 Australian GP 4-day rates (AUD). Stands, canopies and seats are illustrative.<br/>Map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
      ],
    },
  },
  {
    id: 'sh',
    name: '上海国际赛车场', nameEn: 'Shanghai International Circuit',
    short: '上海国际赛车场', shortEn: 'Shanghai Circuit',
    city: '上海', cityEn: 'Shanghai', gp: '中国大奖赛', gpEn: 'Chinese Grand Prix',
    km: '5.451', turns: 16, hasStands: true, hasSeats: true,
    load: () => import('./shanghai.js'),
    dict: {
      title: ['上海国际赛车场 · Shanghai International Circuit', 'Shanghai International Circuit · Formula 1 Chinese Grand Prix'],
      brandName: ['上海国际赛车场', 'Shanghai International Circuit'],
      brandShort: ['上海国际赛车场', 'Shanghai Circuit'],
      brandSub: ['Shanghai International Circuit · 5.451 km · 16 弯', '上海国际赛车场 · 5.451 km · 16 turns'],
      splashSub: ['FORMULA 1 · 中国大奖赛', 'FORMULA 1 · CHINESE GRAND PRIX'],
      listSub: ['2026 三日票 · 人民币', '2026 3-day pass · CNY'],
      footnote: [
        '票价：2026 F1 喜力中国大奖赛官方票价表（久事体育）。<br/>地图数据 © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> 贡献者',
        'Prices: official 2026 F1 Heineken Chinese Grand Prix price list (Juss Sports).<br/>Map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
      ],
    },
  },
  {
    id: 'jp',
    name: '铃鹿赛道', nameEn: 'Suzuka Circuit',
    short: '铃鹿赛道', shortEn: 'Suzuka',
    city: '铃鹿', cityEn: 'Suzuka', gp: '日本大奖赛', gpEn: 'Japanese Grand Prix',
    km: '5.807', turns: 18, hasStands: true, hasSeats: true,
    load: () => (prefetchCircuitAssets('jp'), import('./suzuka.js')),
    dict: {
      title: ['铃鹿赛道 · Suzuka Circuit', 'Suzuka Circuit · Formula 1 Japanese Grand Prix'],
      brandName: ['铃鹿赛道', 'Suzuka Circuit'],
      brandShort: ['铃鹿赛道', 'Suzuka'],
      brandSub: ['Suzuka Circuit · 5.807 km · 18 弯', '铃鹿赛道 · 5.807 km · 18 turns'],
      splashSub: ['FORMULA 1 · 日本大奖赛', 'FORMULA 1 · JAPANESE GRAND PRIX'],
      listSub: ['2027 三日票 · 日元', '2027 3-day pass · JPY'],
      footnote: [
        '票价：铃鹿官网 2027 日本大奖赛成人三日预售价（含税日元）。排座与出入口为示意。<br/>地图数据 © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> 贡献者',
        'Prices: Suzuka website 2027 Japanese GP 3-day advance prices (JPY, tax incl.). Seats and entrances are illustrative.<br/>Map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
      ],
    },
  },
  {
    id: 'mc',
    name: '蒙特卡洛赛道', nameEn: 'Circuit de Monaco',
    short: '蒙特卡洛', shortEn: 'Monaco',
    city: '蒙特卡洛', cityEn: 'Monte Carlo', gp: '摩纳哥大奖赛', gpEn: 'Monaco Grand Prix',
    km: '3.337', turns: 19, hasStands: true, hasSeats: true,
    load: () => (prefetchCircuitAssets('mc'), import('./monaco.js')),
    dict: {
      title: ['蒙特卡洛赛道 · Circuit de Monaco', 'Circuit de Monaco · Formula 1 Grand Prix de Monaco'],
      brandName: ['蒙特卡洛赛道', 'Circuit de Monaco'],
      brandShort: ['蒙特卡洛', 'Monaco'],
      brandSub: ['Circuit de Monaco · 3.337 km · 19 弯', '蒙特卡洛赛道 · 3.337 km · 19 turns'],
      splashSub: ['FORMULA 1 · 摩纳哥大奖赛', 'FORMULA 1 · GRAND PRIX DE MONACO'],
      listSub: ['2026 三日票 · 欧元', '2026 3-day pass · EUR'],
      footnote: [
        '票价：2026 摩纳哥大奖赛三日与自由观赛参考口径（欧元，X1/X2 及排座为示意）。地形源自 EU-DEM v1.1 与海港基准校正。<br/>地图数据 © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> 贡献者',
        'Prices: 2026 Monaco GP 3-day & GA reference rates (EUR; X1/X2 and seats are illustrative). Terrain uses EU-DEM v1.1 corrected to harbor datum.<br/>Map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
      ],
    },
  },
  {
    id: 'at',
    name: '红牛环赛道', nameEn: 'Red Bull Ring',
    short: '红牛环', shortEn: 'Red Bull Ring',
    city: '斯皮尔伯格', cityEn: 'Spielberg', gp: '奥地利大奖赛', gpEn: 'Austrian Grand Prix',
    km: '4.326', turns: 10, hasStands: true, hasSeats: true,
    load: () => (prefetchCircuitAssets('at'), import('./spielberg.js')),
    dict: {
      title: ['红牛环赛道 · Red Bull Ring', 'Red Bull Ring · Formula 1 Austrian Grand Prix'],
      brandName: ['红牛环赛道', 'Red Bull Ring'],
      brandShort: ['红牛环', 'Red Bull Ring'],
      brandSub: ['Red Bull Ring · 4.326 km · 10 弯', '红牛环赛道 · 4.326 km · 10 turns'],
      splashSub: ['FORMULA 1 · 奥地利大奖赛', 'FORMULA 1 · AUSTRIAN GRAND PRIX'],
      listSub: ['2026 三日票 · 欧元', '2026 3-day pass · EUR'],
      footnote: [
        '票价：2026 奥地利大奖赛公开三日周末票参考价（欧元）。地形源自 EU-DEM v1.1，台体与排座为示意。<br/>地图数据 © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> 贡献者',
        'Prices: published 2026 Austrian GP 3-day weekend rates (EUR). Terrain from EU-DEM v1.1; stands and seats are illustrative.<br/>Map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
      ],
    },
  },
  {
    id: 'gb',
    name: '银石赛道', nameEn: 'Silverstone Circuit',
    short: '银石赛道', shortEn: 'Silverstone',
    city: '银石', cityEn: 'Silverstone', gp: '英国大奖赛', gpEn: 'British Grand Prix',
    km: '5.891', turns: 18, hasStands: true, hasSeats: true, unpriced: true,
    load: () => (prefetchCircuitAssets('gb'), import('./silverstone.js')),
    dict: {
      title: ['银石赛道 · Silverstone Circuit', 'Silverstone Circuit · Formula 1 British Grand Prix'],
      brandName: ['银石赛道', 'Silverstone Circuit'],
      brandShort: ['银石赛道', 'Silverstone'],
      brandSub: ['Silverstone Circuit · 5.891 km · 18 弯', '银石赛道 · 5.891 km · 18 turns'],
      splashSub: ['FORMULA 1 · 英国大奖赛', 'FORMULA 1 · BRITISH GRAND PRIX'],
      pillList: ['看台与座位', 'Grandstands & seats'],
      listTitle: ['看台与座位', 'Grandstands & seats'],
      listSub: ['2026 动态定价 · 英镑', '2026 dynamic pricing · GBP'],
      footnote: [
        '银石实行官网动态调价，无统一固定价目表（2025/2026 三日看台约 £430–£909+，Landostand 2025 固定 £474 / 2026 约 £539 起）。位置参考 2025 英国大奖赛场图。<br/>地图数据 © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> 贡献者',
        'Silverstone uses dynamic pricing with no single fixed price list (2025/2026 3-day stands roughly £430–£909+; Landostand £474 in 2025 / £539+ in 2026). Locations follow the 2025 British GP map.<br/>Map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
      ],
    },
  },
  {
    id: 'it',
    name: '蒙扎国家赛车场', nameEn: 'Autodromo Nazionale Monza',
    short: '蒙扎赛道', shortEn: 'Monza',
    city: '蒙扎', cityEn: 'Monza', gp: '意大利大奖赛', gpEn: 'Italian Grand Prix',
    km: '5.793', turns: 11, hasStands: true, hasSeats: true,
    load: () => (prefetchCircuitAssets('it'), import('./monza.js')),
    dict: {
      title: ['蒙扎国家赛车场 · Autodromo Nazionale Monza', 'Autodromo Nazionale Monza · Formula 1 Italian Grand Prix'],
      brandName: ['蒙扎国家赛车场', 'Autodromo Nazionale Monza'],
      brandShort: ['蒙扎赛道', 'Monza'],
      brandSub: ['Autodromo Nazionale Monza · 5.793 km · 11 弯', '蒙扎国家赛车场 · 5.793 km · 11 turns'],
      splashSub: ['FORMULA 1 · 意大利大奖赛', 'FORMULA 1 · ITALIAN GRAND PRIX'],
      listSub: ['2026 三日票 · 欧元', '2026 3-day pass · EUR'],
      footnote: [
        '票价：2026 意大利大奖赛官方价目表（含税欧元）。台体与排座为示意。<br/>地图数据 © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> 贡献者',
        'Prices: official 2026 Italian GP price list (EUR, VAT incl.). Stands and seats are illustrative.<br/>Map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
      ],
    },
  },
  {
    id: 'sg',
    name: '滨海湾街道赛道', nameEn: 'Marina Bay Street Circuit',
    short: '滨海湾赛道', shortEn: 'Marina Bay',
    city: '新加坡', cityEn: 'Singapore', gp: '新加坡大奖赛', gpEn: 'Singapore Grand Prix',
    km: '4.927', turns: 19, hasStands: true, hasSeats: true, night: true,
    load: () => import('./singapore.js'),
    dict: {
      title: ['滨海湾街道赛道 · Marina Bay Street Circuit', 'Marina Bay Street Circuit · Formula 1 Singapore Grand Prix'],
      brandName: ['滨海湾街道赛道', 'Marina Bay Street Circuit'],
      brandShort: ['滨海湾赛道', 'Marina Bay'],
      brandSub: ['Marina Bay Street Circuit · 4.927 km · 19 弯', '滨海湾街道赛道 · 4.927 km · 19 turns'],
      splashSub: ['FORMULA 1 · 新加坡大奖赛', 'FORMULA 1 · SINGAPORE GRAND PRIX'],
      listSub: ['2027 三日票 · 新币', '2027 3-day pass · SGD'],
      footnote: [
        '票价：新加坡大奖赛官网各看台页面当前显示的三日票成人标价（页面为 2027 年赛事，未找到 2026 年价格）。看台位置据官网与官方 Circuit Park Map，外形与尺寸为示意。<br/>地图数据 © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> 贡献者',
        'Prices: 3-day adult prices currently shown on the Singapore GP grandstand pages (the page is for the 2027 event; no 2026 prices found). Stand locations follow the website and official Circuit Park Map; shapes and sizes are schematic.<br/>Map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
      ],
    },
  },
  {
    id: 'lv',
    name: '拉斯维加斯大道街道赛道', nameEn: 'Las Vegas Strip Circuit',
    short: '拉斯维加斯赛道', shortEn: 'Las Vegas',
    city: '拉斯维加斯', cityEn: 'Las Vegas', gp: '拉斯维加斯大奖赛', gpEn: 'Las Vegas Grand Prix',
    km: '6.201', turns: 17, hasStands: true, hasSeats: true, night: true,
    load: () => (prefetchCircuitAssets('lv'), import('./vegas.js')),
    dict: {
      title: ['拉斯维加斯大道街道赛道 · Las Vegas Strip Circuit', 'Las Vegas Strip Circuit · Formula 1 Las Vegas Grand Prix'],
      brandName: ['拉斯维加斯大道街道赛道', 'Las Vegas Strip Circuit'],
      brandShort: ['拉斯维加斯赛道', 'Las Vegas'],
      brandSub: ['Las Vegas Strip Circuit · 6.201 km · 17 弯', '拉斯维加斯大道街道赛道 · 6.201 km · 17 turns'],
      splashSub: ['FORMULA 1 · 拉斯维加斯大奖赛', 'FORMULA 1 · LAS VEGAS GRAND PRIX'],
      listSub: ['2026 三日票 · 美元', '2026 3-day pass · USD'],
      footnote: [
        '票价：2026 拉斯维加斯大奖赛公开三日票参考起价（美元）。台体、排座与夜间光影为示意。<br/>地图数据 © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> 贡献者',
        'Prices: published 2026 Las Vegas GP 3-day starting reference rates (USD). Stands, seats and night lighting are illustrative.<br/>Map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
      ],
    },
  },
  {
    id: 'ae',
    name: '阿布扎比亚斯码头赛道', nameEn: 'Yas Marina Circuit',
    short: '亚斯码头赛道', shortEn: 'Yas Marina',
    city: '阿布扎比', cityEn: 'Abu Dhabi', gp: '阿布扎比大奖赛', gpEn: 'Abu Dhabi Grand Prix',
    km: '5.281', turns: 16, hasStands: true, hasSeats: true, night: true, passDays: 4, modeledZones: true,
    load: () => (prefetchCircuitAssets('ae'), import('./yas-marina.js')),
    dict: {
      title: ['亚斯码头赛道 · 阿布扎比大奖赛', 'Yas Marina Circuit · Formula 1 Abu Dhabi Grand Prix'],
      brandName: ['阿布扎比亚斯码头赛道', 'Yas Marina Circuit'],
      brandShort: ['亚斯码头赛道', 'Yas Marina'],
      brandSub: ['阿联酋 · 5.281 km · 16 弯', 'United Arab Emirates · 5.281 km · 16 turns'],
      splashSub: ['FORMULA 1 · 阿布扎比大奖赛', 'FORMULA 1 · ABU DHABI GRAND PRIX'],
      listSub: ['2026 四日票 · 阿联酋迪拉姆', '2026 four-day pass · AED'],
      footnote: [
        '票价为 <a href="https://www.abudhabigp.com/en/formula1/tickets-2026/" target="_blank" rel="noopener">2026 主办方</a>公开参考起价。排座与场景尺寸为模型值。<br/>地图数据 © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> 贡献者',
        'Starting rates from the <a href="https://www.abudhabigp.com/en/formula1/tickets-2026/" target="_blank" rel="noopener">2026 organizer</a>. Seats and dimensions are modeled.<br/>Map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
      ],
    },
  },
];

const byId = Object.fromEntries(CIRCUITS.map((c) => [c.id, c]));

function storedCircuit() {
  try { return localStorage.getItem(KEY); } catch { return null; }
}

function resolve() {
  try {
    const q = new URLSearchParams(location.search).get('c');
    if (q && byId[q]) return q;
  } catch { /* 非浏览器环境 */ }
  const s = storedCircuit();
  if (s && byId[s]) return s;
  return 'sh';
}

export let CURRENT = resolve();
export let circuit = byId[CURRENT];

/** 记住当前赛道：下次打开时直接回到这里 */
export function rememberCircuit(id = CURRENT) {
  try { localStorage.setItem(KEY, id); } catch { /* 无痕模式等 */ }
}

export function switchCircuit(id) {
  if (!byId[id] || id === CURRENT) return;
  CURRENT = id;
  circuit = byId[id];
  rememberCircuit(id);
  const u = new URL(location.href);
  u.searchParams.delete('c');
  history.replaceState(history.state, '', u);
}

/** 分享链接：非默认赛道带上 ?c=，朋友打开时直接看到同一条赛道 */
export function shareUrl(base) {
  return CURRENT === 'sh' ? base : `${base}?c=${CURRENT}`;
}
