import * as THREE from 'three';
import { TIER } from '../../engine/palette.js';
import { lampMat, std } from '../../engine/util.js';
import { buildGrandstands } from '../../kits/grandstand-kit.js';
import { buildHospitalityStand, STAND_TIER_COLORS } from '../../kits/stand-catalog-kit.js';
import catalog from './stands-catalog.json';
import layout from './stand-layout.json';

const CATALOG_BY_CODE = new Map(catalog.stands.map(s => [s.code, s]));

function zoneSpec(cat, sectionKey, color) {
  const sec = cat.sections?.[sectionKey];
  const price = sec?.price ?? cat.price ?? null;
  const hasPrice = price != null;
  return {
    name: sec?.name ?? (cat.kind === 'hospitality' ? '贵宾包厢（未公布单价）' : '三日参考票'),
    nameEn: sec?.nameEn ?? (cat.kind === 'hospitality' ? 'Hospitality (price unpublished)' : '3-day ref. pass'),
    color,
    price,
    priceRange: cat.priceRange && hasPrice,
    tag: hasPrice ? '2026 参考价' : '官方预订',
    tagEn: hasPrice ? '2026 ref. price' : 'Hospitality',
    note: hasPrice
      ? '2026 拉斯维加斯大奖赛三日票公开参考起价（美元 USD）；具体排区价格随档位浮动'
      : '高端贵宾观赛区，独立挂牌价未列入常规公开看台价目表',
    noteEn: hasPrice
      ? '2026 Las Vegas GP 3-day pass published starting reference (USD); varies by tier'
      : 'VIP hospitality club; standalone tariff not listed in public grandstand tables',
  };
}

function makeSeatSpec(item) {
  const catKey = item.family || item.code;
  const cat = CATALOG_BY_CODE.get(catKey);
  const color = cat.kind === 'hospitality' ? TIER.vip : (STAND_TIER_COLORS[cat.color] ?? STAND_TIER_COLORS.blue);
  const sec = cat.sections?.[item.code];
  const spec = {
    id: `LV-${item.code}`,
    code: item.code,
    name: sec ? `${cat.name} ${item.code}` : cat.name,
    nameEn: sec ? `${cat.nameEn} ${item.code}` : cat.nameEn,
    type: 'seats',
    schematic: true,
    maxRows: item.family === 'PG' ? 15 : item.family === 'SG' ? 12 : undefined,
    polygon: item.polygon,
    color,
    viewAt: item.target,
    covered: Boolean(item.covered),
    bench: Boolean(item.bench),
    gate: cat.gateZh,
    gateEn: cat.gate,
    turns: sec?.turns ?? cat.turns,
    turnsEn: sec?.turnsEn ?? cat.turnsEn,
    desc: cat.desc,
    descEn: cat.descEn,
  };
  if (item.seatingEye) spec.seatingEye = item.seatingEye;
  if (item.overviewEye) spec.overviewEye = item.overviewEye;

  if (item.family) {
    spec.family = item.family;
    spec.familyId = `LV-${item.family}`;
    spec.familyCode = item.family;
    spec.familyLabel = [cat.name, cat.nameEn];
    spec.familyTurns = [cat.turns, cat.turnsEn];
    spec.familyZones = Object.fromEntries(
      Object.keys(cat.sections).map(k => [k, zoneSpec(cat, k, color)]),
    );
    spec.section = item.code;
    spec.zones = { g: spec.familyZones[item.code] };
  } else {
    spec.zones = { g: zoneSpec(cat, item.code, color) };
  }
  return spec;
}

function buildHospitality(scene, item) {
  const cat = CATALOG_BY_CODE.get(item.code);
  const color = cat.kind === 'hospitality' ? TIER.vip : (STAND_TIER_COLORS[cat.color] ?? STAND_TIER_COLORS.blue);
  const baseY = item.baseY ?? 0;
  const spec = {
    id: `LV-${item.code}`,
    code: item.code,
    name: cat.name,
    nameEn: cat.nameEn,
    type: 'hospitality',
    schematic: true,
    color,
    covered: true,
    gate: cat.gateZh,
    gateEn: cat.gate,
    turns: cat.turns,
    turnsEn: cat.turnsEn,
    desc: cat.desc,
    descEn: cat.descEn,
    zones: { p: zoneSpec(cat, item.code, color) },
  };
  return buildHospitalityStand(scene, {
    spec,
    polygon: item.polygon,
    target: item.target,
    baseY,
    height: item.height ?? 5.5,
    // For Bellagio Fountain Club (ground-level Strip terrace), build an illuminated luxury glass pavilion
    beforeHitbox: item.code === 'BEL'
      ? ({ center, axis, L, D, H }) => {
        const pav = new THREE.Group();
        pav.name = 'vegas-bellagio-club';
        pav.position.set(center.x, baseY, center.z);
        pav.rotation.y = Math.atan2(-axis.z, axis.x);
        const frameMat = std('#232730', { roughness: 0.45, metalness: 0.4 }, 0.42);
        const glowGlass = lampMat('#3e556b', '#ffe0a8', 0.78, { roughness: 0.2, metalness: 0.35 });
        const trimGold = lampMat('#d6b676', '#ffe3a8', 1.25, { roughness: 0.3 });
        const deck = new THREE.Mesh(new THREE.BoxGeometry(L, 0.45, D), frameMat);
        deck.position.y = 0.22;
        const upper = new THREE.Mesh(new THREE.BoxGeometry(L - 0.8, H - 1.2, D - 0.8), glowGlass);
        upper.position.y = H * 0.5;
        const roof = new THREE.Mesh(new THREE.BoxGeometry(L + 0.8, 0.45, D + 1.2), frameMat);
        roof.position.y = H - 0.22;
        const fascia = new THREE.Mesh(new THREE.BoxGeometry(L + 0.9, 0.22, D + 1.3), trimGold);
        fascia.position.y = H + 0.05;
        pav.add(deck, upper, roof, fascia);
        scene.add(pav);
      }
      : null,
  });
}

export function buildVegasStands(scene, track) {
  const seatSpecs = layout.filter(item => item.type === 'seats').map(makeSeatSpec);
  const { stands, hitboxes } = buildGrandstands(scene, track, seatSpecs);

  for (const item of layout) {
    if (item.type !== 'hospitality') continue;
    const { stand, hitbox } = buildHospitality(scene, item);
    stands.push(stand);
    hitboxes.push(hitbox);
  }

  // Keep palm trees away from all ground-level grandstands
  const standKeepOuts = layout
    .filter(item => (item.baseY ?? 0) < 1)
    .map(item => {
      const xs = item.polygon.map(p => p[0]);
      const ns = item.polygon.map(p => p[1]);
      const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
      const cn = (Math.min(...ns) + Math.max(...ns)) / 2;
      const r = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ns) - Math.min(...ns)) / 2 + 6;
      return [cx, cn, r];
    });

  return { stands, hitboxes, standKeepOuts };
}
