import { t as tr } from '../engine/i18n.js';
import { WEATHER_ICONS, WEATHER_MODES } from '../engine/weather.js';

const weatherShort = (m) => ({
  day: tr('晴天', 'Clear'),
  rain: tr('小雨', 'Rain'),
  storm: tr('暴雨', 'Storm'),
  dusk: tr('黄昏', 'Dusk'),
  night: tr('夜赛', 'Night'),
}[m]);
const weatherMenuName = (m) => ({
  day: tr('晴天白天', 'Clear Day'),
  rain: tr('阴 · 小雨', 'Light Rain'),
  storm: tr('阴 · 暴雨', 'Heavy Storm'),
  dusk: tr('黄昏', 'Dusk'),
  night: tr('夜赛', 'Night'),
}[m]);
export const weatherToast = (m) => ({
  day: tr('晴天白天', 'Clear day'),
  rain: tr('阴 · 小雨 · 路面局部积水', 'Light rain · wet track'),
  storm: tr('阴 · 暴雨 · 赛道明显积水', 'Heavy storm · standing water'),
  dusk: tr('黄昏 · 日落时分', 'Dusk · golden hour'),
  night: tr('夜赛 · 灯光开启', 'Night · lights on'),
}[m]);

export function mountWeatherPanel({ onSelect, signal }) {
  const weatherBtn = document.querySelector('#weatherBtn');
  const weatherIco = document.querySelector('#weatherIco');
  const weatherLbl = document.querySelector('#weatherLbl');
  const weatherMenu = document.querySelector('#weatherMenu');
  let weatherMenuOpen = false;
  function toggleWeatherMenu(open) {
    weatherMenuOpen = open;
    weatherMenu?.classList.toggle('on', open);
    weatherBtn?.classList.toggle('open', open);
    weatherBtn?.setAttribute('aria-expanded', String(open));
  }
  function render(cur) {
    if (weatherIco) weatherIco.innerHTML = WEATHER_ICONS[cur] || '';
    if (weatherLbl) weatherLbl.textContent = weatherShort(cur);
    if (weatherMenu) {
      weatherMenu.innerHTML = WEATHER_MODES.map((m) => `
        <button class="wm-item${m === cur ? ' active' : ''}" role="option" aria-selected="${m === cur}" data-mode="${m}">
          ${WEATHER_ICONS[m]}
          <span>${weatherMenuName(m)}</span>
          <i class="wm-dot" aria-hidden="true"></i>
        </button>`).join('');
    }
  }
  weatherBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleWeatherMenu(!weatherMenuOpen);
  }, { signal });
  weatherMenu?.addEventListener('click', (e) => {
    e.stopPropagation();
    const b = e.target.closest('.wm-item');
    if (!b) return;
    onSelect(b.dataset.mode);
    toggleWeatherMenu(false);
  }, { signal });
  document.addEventListener('click', () => { if (weatherMenuOpen) toggleWeatherMenu(false); }, { signal });
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && weatherMenuOpen) { e.stopImmediatePropagation(); toggleWeatherMenu(false); }
  }, { capture: true, signal });

  return { render, close: () => toggleWeatherMenu(false) };
}
