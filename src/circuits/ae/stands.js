import * as THREE from 'three';
import clipping from 'polygon-clipping';
import { lampMat, std, V } from '../../engine/util.js';
import { createGrassBankMaterial, createLawnMaterial } from '../../engine/textures.js';
import { closeRing, shapeFromRings } from '../../kits/geo-kit.js';
import { meshBatch, sign } from '../../kits/mesh-kit.js';
import { buildHospitalityStand, createStandCatalogHelper, STAND_TIER_COLORS } from '../../kits/stand-catalog-kit.js';

// Official 2026 four-day starting prices in AED. Unpublished tariffs stay null.
const entries = [
  ['M', '主看台', 'Main Grandstand', '起终点直道', 'Start/finish straight', 'main', 6200],
  ['N', '北看台', 'North Grandstand', 'T5 发夹弯', 'T5 hairpin', 'north', 2595],
  ['W', '西看台', 'West Grandstand', 'T6–T7 减速弯', 'T6–T7 chicane', 'west', 4500],
  ['S', '南看台', 'South Grandstand', 'T9 码头弯', 'T9 Marsa Corner', 'south', 2495],
  ['MAR', '码头看台', 'Marina Grandstand', 'T8 与码头路段', 'T8 and the marina section', 'south', 2395],
  ['NS', '北直道看台', 'North Straight Grandstand', 'T5 后长直道', 'Back straight after T5', 'west', 2400],
  ['WS', '西直道看台', 'West Straight Grandstand', 'T6 刹车区', 'T6 braking zone', 'west', 2395],
  ['HILL', '阿布扎比草坡', 'Abu Dhabi Hill', 'T2–T6 草地观赛', 'T2–T6 hillside viewing', 'west', 1995],
  ['PC', '围场俱乐部', 'F1 Paddock Club', '维修楼观景层', 'Pit building hospitality level', 'main', null],
  ['D2', '二号弯露台', 'Deck at Two', 'T2 旗坡露台', 'T2 Flag Hill terrace', 'main', 13995],
  ['SUN', '日落酒廊', 'Sunset Lounge', 'Yas Central 赛道侧露台', 'Yas Central trackside terrace', 'north', null],
  ['CC', '冠军俱乐部', 'F1 Champions Club', '西入口 · T5–T6 屋顶露台', 'West Entrance · Turn 5–6 rooftop terrace', 'west', null],
  ['D9', '九号弯露台', 'Deck at Nine', 'T9 外侧露台', 'T9 trackside terrace', 'south', 13595],
  ['LUNA', '露娜酒廊', 'Luna Lounge', '亚斯会议中心 · 屋顶露台', 'Yas Conference Centre · rooftop terrace', 'marina', null],
  ['16360', '16/360 观景区', '16/360', 'T16 附近', 'Near T16', 'main', null],
  ['SHAMS', '沙姆斯套房', 'Shams Suite', 'T5 北看台观景层', 'North Grandstand hospitality level at T5', 'north', 11295],
  ['HOUSE', '码头观景俱乐部', 'The House', 'T8–T9 滨水赛段', 'T8–T9 waterfront sector', 'south', 2995],
  ['SC', '南看台俱乐部', 'South Club', 'T9 南看台', 'South Grandstand at T9', 'south', 3095],
  ['NSC', '北直道俱乐部', 'North Straight Club', '北直道看台', 'North Straight Grandstand', 'west', 2595],
];

const gateNames = {
  main: ['主看台区', 'Main Grandstand zone'],
  north: ['北入口', 'North Entrance'],
  west: ['西入口', 'West Entrance'],
  south: ['南部观赛区', 'South viewing zone'],
  marina: ['码头步道', 'Marina boardwalk'],
};
const zoneColor = {
  main: STAND_TIER_COLORS.red, north: STAND_TIER_COLORS.blue,
  west: STAND_TIER_COLORS.green, south: STAND_TIER_COLORS.orange, marina: '#916caa',
};

const clubSeats = {
  NSC: ['露天酒廊，正赛从北直道看台的对应座席观看。', 'Open-air lounge with race viewing from the included North Straight Grandstand seats.'],
  SC: ['室内酒廊，正赛从南看台的对应座席观看。', 'Indoor lounge with race viewing from the included South Grandstand seats.'],
};

const catalog = { stands: entries.map(([code, name, nameEn, turns, turnsEn, accessZone, price]) => {
  const covered = !['HILL', 'LUNA', 'NSC'].includes(code);
  const tier = (suffix, zh, en) => ({ code: `${code}-${suffix}`, name: zh, nameEn: en, price, covered });
  return {
    code, name, nameEn, turns, turnsEn, accessZone, roof: covered,
    gateZh: gateNames[accessZone][0], gate: gateNames[accessZone][1],
    desc: clubSeats[code]?.[0] ?? `${turns}。台体、区号及排座按模型标示。`,
    descEn: clubSeats[code]?.[1] ?? `${turnsEn}. Structure, sections and seat numbers are modeled.`,
    zones: code === 'W' ? [tier('6', 'T6 侧', 'T6 side'), tier('7', 'T7 侧', 'T7 side')]
      : [tier('g', '2026 四日票', '2026 four-day pass')],
  };
}) };

const hospitalityStyle = {
  D2: { accent: '#8c6355', canopy: 0.42, screens: true }, SUN: { accent: '#94846a', canopy: 0.44, open: true },
  CC: { accent: '#243d52', canopy: 0.36, screens: true }, D9: { accent: '#b39668', canopy: 0.37 },
  LUNA: { accent: '#505e81', canopy: 0.42, open: true }, '16360': { accent: '#48777d', canopy: 0.48 },
  SHAMS: { accent: '#8c7459', canopy: 0.32 }, HOUSE: { accent: '#427074', canopy: 0.56 },
  SC: { accent: '#566a8b', canopy: 0.38 }, NSC: { accent: '#365968', canopy: 0.61, open: true },
};

function venueGeometry(scene, item, { center, f, axis, L, D, H }) {
  const group = new THREE.Group();
  group.name = `ae-venue-${item.code}`;
  group.position.copy(center).setY(item.baseY);
  group.rotation.y = Math.atan2(-axis.z, axis.x);
  const batch = meshBatch(group);
  const concrete = std('#ccbca7', {}, 0.36);
  const metal = std('#697e87', { metalness: 0.35 }, 0.36);
  const trim = lampMat('#f1ede0', '#ffe3ad', 1.25);
  if (item.type === 'grass') {
    const grass = createGrassBankMaterial();
    grass.name = 'ae-hill-grass';
    group.updateMatrixWorld();
    const toLocal = p => {
      const point = group.worldToLocal(V(...p));
      return [point.x, -point.z];
    };
    const outline = closeRing(item.polygon.map(toLocal));
    const surface = item.surface ? item.surface.map(poly => poly.map(ring => ring.map(toLocal))) : [[outline]];
    for (let i = 0; i < 4; i++) {
      const factor = [1, 0.84, 0.66, 0.48][i];
      const plots = i === 0 ? surface : clipping.intersection(surface, [outline.map(([x, y]) => [x * factor, y * factor])]);
      if (!plots.length) continue;
      const slab = new THREE.ExtrudeGeometry(plots.map(shapeFromRings), { depth: H / 4, bevelEnabled: false });
      batch.add(grass, slab.rotateX(-Math.PI / 2).translate(0, i * H / 4 - 0.05, 0));
    }
    const screen = sign('ABU DHABI HILL', 19, 5, '#12334a');
    screen.position.set(0, 12.6, D * 0.11);
    screen.rotation.y = Math.PI;
    group.add(screen);
    for (const x of [-9, 9]) batch.box(metal, x, 10.3, D * 0.11, 0.45, 5, 0.45);
    for (const x of [-L * 0.23, L * 0.23]) {
      batch.box(metal, x, 6.9, D * 0.16, 0.24, 13.8, 0.24);
      batch.box(trim, x, 13.5, D * 0.16, 2.5, 0.34, 0.8);
    }
  } else {
    const front = f.dot(new THREE.Vector3(Math.sin(group.rotation.y), 0, Math.cos(group.rotation.y))) > 0 ? 1 : -1;
    if (item.host === 'garage') {
      const board = sign('F1 PADDOCK CLUB', 11.5, 0.78, '#193848');
      board.position.set(L * 0.07, 3.58, front * (D / 2 + 0.3));
      board.rotation.y = front < 0 ? Math.PI : 0;
      group.add(board);
      scene.add(group);
      return;
    }
    const { accent: color, canopy, open: openAir, screens } = hospitalityStyle[item.code];
    const accent = std(color, { roughness: 0.62 }, 0.41);
    const glass = lampMat('#547487', '#e8bc8c', 0.37, { roughness: 0.3 });
    const glassAlt = lampMat('#78939c', '#a7d7f8', 0.17, { roughness: 0.3 });
    const roof = std('#f0e8d9', {}, 0.42);
    const deck = std('#a28c76', {}, 0.32);
    const upholstery = std('#e2d4be', {}, 0.38);
    const ground = 0.10;
    batch.box(concrete, 0, ground, 0, L, 0.30, D);
    if (item.supportY != null) {
      const lift = item.baseY - item.supportY;
      batch.box(concrete, 0, -lift / 2, 0, L, lift, D);
      const step = lift / 5;
      for (let i = 0; i < 5; i++) {
        const thickness = step * (5 - i);
        batch.box(concrete, -L / 2 + 2.8, -lift + thickness / 2, front * (D / 2 + (i + 0.5) * 0.25), 2.1, thickness, 0.25);
      }
    }
    if (item.host === 'N' || item.host === 'NS' || item.host === 'central' || item.host === 'terrace') {
      const support = new THREE.Group();
      support.name = `ae-support-${item.code}`;
      group.add(support);
      const base = meshBatch(support);
      base.box(concrete, 0, -0.22, 0, L, 0.44, D);
      const bays = Math.ceil(L / 6.6);
      for (let j = 0; j < bays; j++) for (const z of [-D * 0.4, D * 0.4]) {
        const x = (j + 0.5) * L / bays - L / 2;
        base.box(concrete, x, -item.baseY * 0.5 - 0.025, z, 0.46, item.baseY + 0.05, 0.48);
      }
      if (item.host === 'N') {
        for (const x of [-L * 0.39, L * 0.39]) {
          base.box(concrete, x, -item.baseY / 2, -front * D * 0.16, 4.2, item.baseY, D * 0.62);
          for (const y of [-12.2, -8.7, -5.2]) {
            base.box(glass, x, y, -front * D * 0.48, 1.8, 2.1, 0.15);
            base.box(concrete, 0, y - 1.5, 0, L, 0.26, D * 0.88);
          }
        }
      } else if (item.host === 'central') {
        base.box(concrete, 0, -item.baseY / 2, -front * (D * 0.5 - 0.65), L * 0.95, item.baseY, 1.3);
      } else if (item.host === 'terrace') {
        base.box(deck, 0, -item.baseY * 0.5 - 0.025, 0, L - 0.14, item.baseY + 0.05, D - 0.16);
      }
      base.flush();
    }
    if (item.host === 'S') {
      batch.box(concrete, 0, 0.05, front * (D / 2 + 0.7), L * 0.66, 0.11, 1.6);
    }
    if (item.host === 'NS') {
      const count = Math.ceil((item.baseY + 0.25) / 0.177);
      const rise = (item.baseY + 0.25) / count;
      const tread = 0.3;
      const stairsX = L * 0.24;
      for (let i = 0; i < count; i++) {
        const h = (count - i) * rise;
        batch.box(concrete, stairsX, -item.baseY + h / 2, -front * (D / 2 + tread * (i + 0.5)), 2.1, h, tread + 0.011);
      }
      for (const x of [stairsX - 1.02, stairsX + 1.02]) {
        batch.beam(metal, new THREE.Vector3(x, 1.20, -front * D / 2),
          new THREE.Vector3(x, 0.95 - item.baseY, -front * (D / 2 + count * tread)), 0.07);
        for (const i of [0, 7, 14, count - 1]) {
          batch.box(metal, x, 0.63 - i * rise, -front * (D / 2 + tread * (i + 0.5)), 0.07, 0.87, 0.07);
        }
      }
    }
    const frames = Math.ceil((L - 0.50) / 3.7), pitch = (L - 0.50) / frames;
    const back = -front * D * 0.40;
    const arcade = front * D * (openAir ? 0.08 : 0.18);
    const edge = front * (D / 2 - 0.18);
    const top = H - 0.32;
    const bar = -front * D * 0.23;
    const terrace = item.code === 'SUN' ? createLawnMaterial() : deck;
    batch.box(terrace, 0, 0.28, 0, L - 0.11, 0.06, D - 0.12);
    batch.box(roof, 0, top + 0.12, back * 0.57, L, 0.28, D * canopy);
    batch.box(accent, 0, top + 0.08, back * 0.57 - front * D * canopy / 2, L, 0.38, 0.26);
    batch.box(accent, 0, top + 0.08, back * 0.57 + front * D * canopy / 2, L, 0.38, 0.26);
    for (let i = 0; i <= frames; i++) {
      const x = i * pitch - L / 2 + 0.25;
      batch.box(accent, x, (top + 0.29) / 2, back, 0.18, top - 0.29, 0.21);
      batch.box(accent, x, (top + 0.29) / 2, arcade, 0.19, top - 0.29, 0.24);
      batch.box(accent, x, top - 0.08, (back + arcade) / 2, 0.17, 0.17, Math.abs(back - arcade));
      batch.box(trim, x, top - 0.23, (back + arcade) / 2, 0.08, 0.055, 0.76);
      if (i === frames) continue;
      const mid = x + pitch / 2;
      if (!openAir) {
        for (const z of [back, arcade]) {
          const paneHeight = top - 0.66;
          batch.box(i % 3 === 0 ? glassAlt : glass, mid, 0.45 + paneHeight / 2, z, pitch - 0.18, paneHeight, 0.093);
          batch.box(metal, mid, 0.45 + paneHeight / 2, z, 0.055, paneHeight, 0.13);
          batch.box(accent, mid, 0.55, z, pitch - 0.13, 0.32, 0.14);
        }
      }
      batch.box(accent, mid, 0.36, edge, pitch, 0.13, 0.15);
      batch.box(metal, x, 0.85, edge, 0.086, 1.08, 0.092);
      batch.box(metal, mid, 0.86, edge, pitch - 0.06, 0.04, 0.07);
      const table = front * D * 0.34;
      batch.box(roof, mid, 0.93, table, 1.18, 0.10, 0.64);
      batch.box(accent, mid, 0.61, table, 0.16, 0.62, 0.16);
      for (const dx of [-0.85, 0.85]) {
        batch.box(accent, mid + dx, 0.49, table, 0.46, 0.34, 0.45);
        batch.box(upholstery, mid + dx, 0.68, table, 0.48, 0.10, 0.46);
      }
    }
    batch.box(metal, 0, 1.35, edge, L - 0.13, 0.09, 0.11);
    if (item.code === 'SUN') {
      const safetyGlass = std('#b9dcd3', { roughness: 0.27, transparent: true, opacity: 0.34, depthWrite: false }, 0.29);
      for (let i = 0; i < frames; i++) {
        batch.box(safetyGlass, (i + 0.5) * pitch - L / 2 + 0.25, 0.85, edge, pitch - 0.09, 0.91, 0.055);
      }
    }
    if (screens) {
      const z = front * (D / 2 - 0.34);
      const depth = Math.abs(z - arcade), center = (z + arcade) / 2;
      const width = L * 0.39;
      const offset = L * 0.26;
      batch.box(accent, offset, top - 0.38, arcade, width, 0.21, 0.16);
      batch.box(accent, offset, top - 0.38, z, width, 0.22, 0.20);
      for (let x = offset - width / 2; x <= offset + width / 2 + 0.02; x += 0.55) {
        batch.box(accent, x, top - 0.23, center, 0.075, 0.14, depth + 0.16);
      }
      for (const x of [offset - width / 2 + 0.15, offset + width / 2 - 0.15]) {
        batch.box(accent, x, (top + 0.04) / 2, z, 0.19, top - 0.54, 0.19);
        batch.box(deck, x, 0.53, center, 1.29, 0.46, Math.min(1.07, depth));
      }
    }
    if (openAir) {
      for (const x of [-L * 0.25, L * 0.25]) {
        batch.box(accent, x, 0.70, bar, L * 0.22, 0.82, 1.17);
        batch.box(roof, x, 1.17, bar, L * 0.24, 0.14, 1.35);
        batch.box(trim, x, 1.07, bar - front * 0.60, L * 0.22, 0.07, 0.075);
        if (item.code === 'SUN') {
          const parasol = new THREE.ConeGeometry(1.22, 0.37, 8).translate(x, 2.65, front * D * 0.24);
          batch.add(roof, parasol);
          batch.box(metal, x, 1.48, front * D * 0.24, 0.075, 2.34, 0.075);
        }
      }
    } else {
      batch.box(roof, 0, top + 0.11, (back + arcade) / 2, L, 0.25, Math.abs(back - arcade) + 0.38);
      const span = Math.abs(back - arcade);
      for (const x of [-L / 2 + 0.25, L / 2 - 0.25]) {
        batch.box(glassAlt, x, top / 2 + 0.16, (back + arcade) / 2, 0.12, top - 0.62, span - 0.10);
        for (let i = 1; i <= 3; i++) {
          batch.box(accent, x, top / 2 + 0.16, back + (arcade - back) * i / 4, 0.18, top - 0.62, 0.10);
        }
      }
      batch.box(trim, 0, top - 0.24, arcade + front * 0.19, L - 0.36, 0.075, 0.09);
    }
    const title = entries.find(([code]) => code === item.code)[2].toUpperCase();
    for (const side of [-1, 1]) {
      const board = sign(title, Math.min(L * 0.65, title.length * 0.47), 0.52, color);
      board.position.set(0, top + 0.16, back * 0.57 + side * (D * canopy / 2 + 0.15));
      board.rotation.y = side === -1 ? Math.PI : 0;
      group.add(board);
    }
  }
  batch.flush();
  scene.add(group);
}

export function yasStandCatalog(layout) {
  return createStandCatalogHelper({
    prefix: 'AE', catalog, layout, zoneColor, zoneName: {}, groundAt: () => 0,
    schematic: true,
    standTuning: ({ maxRows, arc }) => ({ maxRows, seatPitch: arc ? 0.54 : 0.51, rowDepth: 0.85 }),
    zoneMeta: (cat, zone, hasPrice) => ({
      priceRange: hasPrice, tag: hasPrice ? '2026 官方起价' : '票价未收录',
      tagEn: hasPrice ? '2026 official starting price' : 'Price not recorded',
      note: hasPrice ? '2026 四日票公开参考起价，单位 AED。' : '对应票种的公开起价暂未收录。',
      noteEn: hasPrice ? 'Published 2026 four-day starting rate in AED.' : 'Public starting rate not recorded.',
    }),
  });
}

export function buildYasStands(scene, track, layout) {
  const helper = yasStandCatalog(layout);
  const { stands, hitboxes, seatItems } = helper.buildSeatedStands(scene, track);
  for (const item of layout.filter(item => item.type !== 'seats')) {
    const cat = helper.catByCode[item.code];
    const view = item.viewing;
    let spectator;
    if (view) {
      const goal = track.pts[track.nearest(view.aim[0], view.aim[2])].clone();
      goal.y += view.aim[1];
      let eye = view.eye;
      if (view.stand) {
        const seats = stands.find(stand => stand.spec.code === view.stand);
        const candidates = seats.seats.flatMap((seat, i) => seat.row === view.row
          ? [new THREE.Vector3().fromArray(seats.base, i * 3)] : []);
        const seat = candidates.reduce((a, b) => a.distanceToSquared(goal) < b.distanceToSquared(goal) ? a : b);
        eye = seat.add(new THREE.Vector3(0, 1.25, 0)).toArray();
      }
      spectator = { eye, aim: goal.toArray(), grandstand: view.stand };
    }
    const { stand, hitbox } = buildHospitalityStand(scene, {
      ...item,
      spec: { ...cat, id: `AE-${item.code}`, type: item.type, covered: cat.roof, schematic: true,
        gate: cat.gateZh, gateEn: cat.gate, overviewEye: item.overviewEye, spectator,
        color: item.type === 'grass' ? '#6f9246' : '#b3803d', zones: helper.buildZonesMap(cat) },
      beforeHitbox: frame => venueGeometry(scene, item, frame),
    });
    stands.push(stand);
    hitboxes.push(hitbox);
  }
  return { stands: helper.orderByCatalog(stands), hitboxes, seatItems };
}
