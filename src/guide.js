// 新手引导：第一次打开时逐步指出主要操作；右上角“?”可随时重看
import { t, L, onLang } from './i18n.js';
import { CIRCUITS, circuit } from './circuits/index.js';

const KEY = 'sic-guide-v5'; // 新增“切换赛道”并按赛道定制后升级版本号，老用户也会再看到一次
let info = null; // 当前赛道档案的 info

const ICON_HELP = '<svg viewBox="0 0 24 24"><path d="M9.2 9.2a3 3 0 0 1 5.6 1.4c0 2-2.8 2.4-2.8 4.2"/><circle cx="12" cy="18" r=".9" fill="currentColor" stroke="none"/></svg>';
const ICON_FLAG = '<svg viewBox="0 0 24 24"><path d="M5 21V4m0 0h11l-2.2 4.5L16 13H5"/></svg>';
const ICON_MOVE = '<svg viewBox="0 0 24 24"><path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/></svg>';
const ICON_SEAT = '<svg viewBox="0 0 24 24"><path d="M6 11V7a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v4M4 13a2 2 0 0 1 4 0v2h8v-2a2 2 0 0 1 4 0v5H4zM7 18v2M17 18v2"/></svg>';

const mobile = () => innerWidth <= 860;
// 步骤按当前赛道定制：没有看台的赛道不讲“看台与票价”“选座”，弯道数、夜间说明随赛道变化
const switchNames = () => CIRCUITS.map((c) => L(c, 'name')).join(t('、', ', '));
const buildSteps = () => [
  { icon: ICON_FLAG, title: () => t(`欢迎来到${circuit.name}`, `Welcome to ${circuit.nameEn}`),
    body: () => info.guide.welcome() },
  { target: '#brand', title: () => t('切换赛道', 'Switch circuit'),
    body: () => t(`点这里可以在不同赛道之间切换（现有：${switchNames()}）。每次打开会回到你上次退出时看的赛道，第一次来默认是上海。`, `Tap here to switch between circuits (available: ${switchNames()}). Next time you open the site you will land on the circuit you last left; first-time visitors start in Shanghai.`) },
  { icon: ICON_MOVE, title: () => t('自由查看', 'Look around'),
    body: () => (mobile()
      ? t('单指拖动移动，双指捏合缩放，双指拖动旋转视角。一直放大到地面后继续放大，就能向前走，可以站在任何位置观察。', 'Drag with one finger to move, pinch to zoom, drag with two fingers to rotate. Keep zooming in at ground level to walk forward and look from anywhere.')
      : t('按住左键拖动移动，右键拖动旋转视角，滚轮朝鼠标所指处缩放。一直放大到地面后继续滚动，就能向前走，可以站在任何位置观察。', 'Left-drag to move, right-drag to rotate, scroll to zoom towards the pointer. Keep scrolling at ground level to walk forward and look from anywhere.')) },
  ...(circuit.hasStands ? [{ target: '#pillList', title: () => circuit.unpriced ? t('看台与座位', 'Grandstands & seats') : t('看台与票价', 'Grandstands & prices'),
    body: () => circuit.unpriced
      ? t('点这里查看已建的示意看台；票价和官方细分票区尚未收录。', 'Open the list of schematic grandstands; prices and official ticket subdivisions are not recorded.')
      : t('点这里展开看台列表，查看每个看台的位置和官方票价。点击任一看台，镜头会飞到那里，并显示看台详情。', 'Tap here to open the list of grandstands with their locations and official prices. Pick one to fly there and see its details.') }] : []),
  { target: '#pillInfo', title: () => t('赛道信息', 'Circuit info'),
    body: () => t('赛道长度、弯道与参考基准等基本信息及模型说明都在这里。', 'Track length, corners, reference edition and model notes are all here.') },
  ...(circuit.hasSeats ? [{ title: () => t('选座与座位视角', 'Seats & seat view'), icon: ICON_SEAT,
    body: () => t('在看台详情里点「进入选座」，再点选座位；双击座位或点「座位视角」，就能坐在这个座位上看赛道。', 'In a stand’s details, choose "Choose seats" and pick a seat. Double-click it or press "Seat view" to see the track from that seat.') }] : []),
  { target: '#minimap', title: () => t('赛道小地图', 'Track map'),
    body: () => t(`小地图标出了 ${circuit.turns} 个弯道和各看台的位置，点击看台圆点也能直接跳转。`, `The map shows all ${circuit.turns} turns and every stand — click a stand’s dot to jump there.`) },
  { target: '#pillSat', title: () => t('卫星图', 'Satellite view'),
    body: () => t('切换到卫星影像查看赛道和场馆位置，再点一下切回模型底图。', 'Switch to satellite imagery to see where the track and venue features sit. Tap again to return to the model ground.') },
  { target: '#themeSeg', title: () => t('白天 / 黑夜', 'Day / night'),
    body: () => info.guide.night() },
  { target: '#langSeg', title: () => t('中文 / English', 'English / 中文'),
    body: () => t('随时切换界面语言。', 'Switch the interface language at any time.') },
  { target: '.dock', title: () => t('回到全景', 'Back to overview'),
    body: () => t('看迷路了？随时点「全景」回到俯瞰视角。现在开始探索吧。', 'Lost? Press "Overview" to return to the bird’s-eye view. Enjoy exploring.') },
];
let STEPS = [];

export function initGuide(circuitInfo, { force = false, offer = true } = {}) {
  info = circuitInfo;
  STEPS = buildSteps();
  let seen = false;
  try { seen = localStorage.getItem(KEY) === '1'; } catch { /* 无痕模式等 */ }
  addHelpButton();
  if ((offer && !seen) || force) setTimeout(start, 2200); // 等开场镜头落定
}

function addHelpButton() {
  if (document.getElementById('guideBtn')) return;
  const b = document.createElement('button');
  b.id = 'guideBtn';
  b.className = 'help-btn glass';
  b.title = t('操作引导', 'Quick guide');
  b.setAttribute('aria-label', b.title);
  b.innerHTML = ICON_HELP;
  b.addEventListener('click', start);
  document.querySelector('.top-right')?.appendChild(b);
  onLang(() => { b.title = t('操作引导', 'Quick guide'); b.setAttribute('aria-label', b.title); });
}

let root = null;
function start() {
  if (root) return;
  let i = 0;
  root = document.createElement('div');
  root.id = 'guide';
  root.innerHTML = `<div class="g-ring"></div>
    <div class="g-card glass" role="dialog" aria-modal="true" aria-labelledby="gTitle">
      <button class="g-skip">${t('跳过', 'Skip')}</button>
      <div class="g-icon"></div>
      <h3 id="gTitle"></h3><p></p>
      <div class="g-foot"><div class="g-dots"></div>
        <div class="g-btns"><button class="g-prev">${t('上一步', 'Back')}</button><button class="g-next"></button></div></div>
    </div>`;
  document.body.appendChild(root);
  const ring = root.querySelector('.g-ring'), card = root.querySelector('.g-card');
  const dots = root.querySelector('.g-dots');
  dots.innerHTML = STEPS.map(() => '<i></i>').join('');
  const done = () => {
    try { localStorage.setItem(KEY, '1'); } catch { /* ignore */ }
    root.classList.remove('on');
    removeEventListener('keydown', onKey); removeEventListener('resize', place);
    const r = root; root = null;
    setTimeout(() => r.remove(), 350);
  };
  const go = (k) => { if (k >= STEPS.length) return done(); i = Math.max(0, k); render(); };
  function place() {
    const s = STEPS[i];
    const el = s.target && document.querySelector(s.target);
    const r = el && el.getClientRects().length ? el.getBoundingClientRect() : null; // fixed 定位元素的 offsetParent 为 null，不能用它判断可见
    const cw = card.offsetWidth, ch = card.offsetHeight, W = innerWidth, H = innerHeight, m = 14;
    if (!r || !r.width) {
      ring.classList.add('none');
      ring.style.left = W / 2 + 'px'; ring.style.top = H / 2 + 'px'; ring.style.width = ring.style.height = '0px';
      card.style.left = (W - cw) / 2 + 'px'; card.style.top = mobile() ? H - ch - 24 + 'px' : (H - ch) / 2 + 'px';
      return;
    }
    const pad = 8;
    ring.classList.remove('none');
    ring.style.left = r.left - pad + 'px'; ring.style.top = r.top - pad + 'px';
    ring.style.width = r.width + pad * 2 + 'px'; ring.style.height = r.height + pad * 2 + 'px';
    // 卡片放在目标旁边空间最大的一侧
    const room = { right: W - r.right, left: r.left, below: H - r.bottom, above: r.top };
    let x, y;
    if (mobile()) { x = (W - cw) / 2; y = room.below > ch + 30 ? r.bottom + 18 : Math.max(m, r.top - ch - 18); }
    else if (room.right > cw + 40) { x = r.right + 22; y = Math.min(Math.max(m, r.top), H - ch - m); }
    else if (room.left > cw + 40) { x = r.left - cw - 22; y = Math.min(Math.max(m, r.top), H - ch - m); }
    else if (room.above > ch + 30) { x = Math.min(Math.max(m, r.left + r.width / 2 - cw / 2), W - cw - m); y = r.top - ch - 22; }
    else { x = Math.min(Math.max(m, r.left + r.width / 2 - cw / 2), W - cw - m); y = r.bottom + 22; }
    card.style.left = x + 'px'; card.style.top = y + 'px';
  }
  function render() {
    const s = STEPS[i];
    const iconEl = root.querySelector('.g-icon');
    if (s.icon) iconEl.innerHTML = s.icon;
    else iconEl.textContent = String(i + 1);
    iconEl.classList.toggle('num', !s.icon);
    root.querySelector('h3').textContent = s.title();
    root.querySelector('p').textContent = s.body();
    dots.querySelectorAll('i').forEach((d, k) => d.classList.toggle('on', k === i));
    root.querySelector('.g-prev').style.display = i ? '' : 'none';
    root.querySelector('.g-skip').style.display = i < STEPS.length - 1 ? '' : 'none';
    root.querySelector('.g-next').textContent = i === 0 ? t('开始', 'Start') : i === STEPS.length - 1 ? t('完成', 'Done') : t('下一步', 'Next');
    card.classList.remove('pop'); void card.offsetWidth; card.classList.add('pop');
    place();
  }
  const onKey = (e) => {
    if (e.key === 'Escape') done();
    else if (e.key === 'Enter' || e.key === 'ArrowRight') go(i + 1);
    else if (e.key === 'ArrowLeft') go(i - 1);
  };
  root.querySelector('.g-next').onclick = () => go(i + 1);
  root.querySelector('.g-prev').onclick = () => go(i - 1);
  root.querySelector('.g-skip').onclick = done;
  addEventListener('keydown', onKey); addEventListener('resize', place);
  render();
  requestAnimationFrame(() => root?.classList.add('on'));
  setTimeout(() => root?.classList.add('on'), 50);
  root.querySelector('.g-next').focus();
}
