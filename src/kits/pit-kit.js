import * as THREE from 'three';
import { asGround } from '../engine/osm.js';
import { TEAMS } from '../engine/teams.js';
import { canvasTex, floodlit, lampMat, makePath, ribbon, std, V } from '../engine/util.js';
import { meshBatch, sign } from './mesh-kit.js';
import { indexPath } from './circuit-kit.js';
import { buildPitConsoles } from './pit-consoles.js';

export const TEAM_SHORT_LABELS = {
  redbull: 'RED BULL',
  astonmartin: 'ASTON MARTIN',
  racingbulls: 'RACING BULLS',
};

/** Resolve canonical uppercase bay label for an F1 team. */
export const pitTeamLabel = (team, useShort = true) => (
  (useShort && TEAM_SHORT_LABELS[team.id]) || team.name.toUpperCase()
);

/**
 * Resolve ordered pit bay assignments reading TEAMS from src/teams.js (2027 order).
 * Supports 'blocks', 'ranges', 'numbered', and 'sections' modes with Entry->Exit direction control.
 */
export function buildPitBays(spec) {
  const { mode, reverse = false } = spec;
  if (mode === 'blocks') {
    const offset = spec.teamOffset ?? 0;
    return Array.from({ length: spec.totalBays }, (_, i) => {
      const slot = Math.floor((i - offset) / spec.baysPerTeam);
      if (i < offset || slot >= TEAMS.length) return undefined;
      return reverse ? TEAMS[TEAMS.length - 1 - slot] : TEAMS[slot];
    });
  }
  if (mode === 'ranges') {
    return Array.from({ length: spec.totalBays }, (_, i) => {
      const idx = spec.ranges.findIndex(([from, to]) => i + 1 >= from && i + 1 <= to);
      if (idx < 0) return undefined;
      return reverse ? TEAMS[TEAMS.length - 1 - idx] : TEAMS[idx];
    });
  }
  if (mode === 'numbered') {
    return Array.from({ length: spec.totalBays }, (_, i) => {
      const pos = reverse
        ? Math.floor((spec.totalBays - i - 0.5) * spec.numberedMax / spec.totalBays) + 1
        : Math.floor((i + 0.5) * spec.numberedMax / spec.totalBays) + 1;
      if (pos > spec.totalBays) return undefined;
      const teamIdx = spec.teamStarts.findLastIndex((s) => s <= pos);
      return teamIdx >= 0 ? TEAMS[teamIdx] : undefined;
    });
  }
  const out = [];
  for (const part of spec.sections) {
    if (typeof part === 'string') {
      out.push(part);
      continue;
    }
    const list = TEAMS.slice(part.from ?? 0, part.to);
    const ordered = (part.reverse ?? reverse) ? [...list].reverse() : list;
    for (const t of ordered) {
      for (let k = 0; k < part.baysPerTeam; k++) out.push(t);
    }
  }
  return out;
}

/** Sample map.pit polyline with uniform spacing and ground elevation queries. */
export function pitPathWithGround(map, getGround, step = 1.7) {
  const src = map.pit;
  const pts = [];
  for (let i = 0; i < src.length - 1; i++) {
    const [ax, an, ay = 0] = src[i];
    const [bx, bn, by = 0] = src[i + 1];
    const count = Math.max(1, Math.ceil(Math.hypot(bx - ax, bn - an) / step));
    for (let j = 0; j < count; j++) {
      const t = j / count;
      const x = THREE.MathUtils.lerp(ax, bx, t);
      const n = THREE.MathUtils.lerp(an, bn, t);
      const y = getGround ? getGround(x, -n) : THREE.MathUtils.lerp(ay, by, t);
      pts.push(V(x, n, y));
    }
  }
  const [lx, ln, ly = 0] = src.at(-1);
  pts.push(V(lx, ln, getGround ? getGround(lx, -ln) : ly));
  return makePath(pts, false);
}

/** Compute signed lateral intersections from each pit path sample to a track edge polyline. */
export function intersectTrackEdgeOffsets(path, track, edge, kWindow = 5, clampRange = null) {
  return path.pts.map((p, i) => {
    const k = track.nearest(p.x, p.z);
    const n = path.nor[i];
    let best = Infinity;
    for (let j = k - kWindow; j <= k + kWindow; j++) {
      const a = edge[(j + track.N) % track.N];
      const b = edge[(j + 1 + track.N) % track.N];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const det = n.x * dz - n.z * dx;
      if (Math.abs(det) < 1e-4) continue;
      const ax = a.x - p.x;
      const az = a.z - p.z;
      const t = (ax * n.z - az * n.x) / det;
      if (t < 0 || t > 1) continue;
      const s = (ax * dz - az * dx) / det;
      if (Math.abs(s) < Math.abs(best)) best = s;
    }
    return clampRange ? THREE.MathUtils.clamp(best, clampRange[0], clampRange[1]) : best;
  });
}

/** Taper pit-lane apron smoothly from entry/exit width out to garage frontage. */
export function computePitApron(path, anchorPt, along, inward, length, {
  minWidth,
  pad = 0.13,
  dirSign = -1,
  negMouth = false,
  skipSmallAlign = false,
  taperEdge = -22,
  taperEnd = 1,
}) {
  return path.pts.map((p, i) => {
    const dot = path.nor[i].dot(inward);
    const align = negMouth ? dot : dirSign * dot;
    if (skipSmallAlign && Math.abs(align) < 0.5) return minWidth;
    const denom = negMouth ? align : Math.max(align, 0.5);
    const reach = p.clone().sub(anchorPt).dot(inward) / denom;
    const mouth = p.clone().addScaledVector(path.nor[i], negMouth ? -reach : reach);
    const u = mouth.sub(anchorPt).dot(along);
    const taper = THREE.MathUtils.smoothstep(Math.min(u, length - u), taperEdge, taperEnd);
    const target = (negMouth ? reach : reach * dirSign) + pad;
    return THREE.MathUtils.lerp(minWidth, Math.max(minWidth, target), taper);
  });
}

/** Shared spatial indices, asphalt lookup, merge predicate, and ribbon painter for pit lanes. */
export function createPitLaneContext(scene, root, track, path, {
  position,
  fallbackAsphalt = '#383c3d',
}) {
  const raceAt = indexPath(track.pts, true, 28);
  const laneAt = indexPath(path.pts, false, 48);
  const asphalt = scene.getObjectByName('circuit-asphalt')?.material
    ?? std(fallbackAsphalt, { roughness: 0.92 }, 0.55);

  const joins = (i, off, tolerance = 0.65) => {
    const p = position(i, off, 0);
    const hit = raceAt(p.x, p.z);
    return Boolean(hit && hit.d < track.widthAt(hit.i) + tolerance);
  };

  const addPavement = (name, ribbonOpts, { order = -1.18, depthWriteAfter = 'restore' } = {}) => {
    const prevDepthWrite = asphalt.depthWrite;
    const lanes = new THREE.Mesh(ribbon(path, ribbonOpts), asphalt);
    lanes.name = name;
    root.add(asGround(lanes, order));
    asphalt.depthWrite = depthWriteAfter === 'restore' ? prevDepthWrite : Boolean(depthWriteAfter);
    return lanes;
  };

  const paint = (lo, hi, mat, skip, { y, heightAt, yOff = 0.043, order = -0.97 } = {}) => {
    const opts = { offA: hi, offB: lo, skip };
    if (heightAt) opts.heightAt = (x, z) => heightAt(x, z) + yOff;
    else opts.y = y + yOff;
    const item = new THREE.Mesh(ribbon(path, opts), mat);
    root.add(asGround(item, order));
    return item;
  };

  return { raceAt, laneAt, asphalt, joins, addPavement, paint };
}

/** Build concrete pit wall barrier, top rail, and spaced upright posts along non-merging samples. */
export function buildPitWall(batch, path, position, {
  wallOff,
  wallRelY,
  topCapRelY = null,
  topCapThick = 0.24,
  railRelY,
  postBotRelY,
  postTopRelY,
  wallThick = 0.56,
  railThick = 0.09,
  postThick = 0.07,
  skip = null,
  maxDist = Infinity,
}) {
  let wallStart = -1;
  let wallEnd = -1;
  for (let i = 1; i < path.N; i++) {
    if (path.dist[i] > maxDist) continue;
    if (skip && (skip(i) || skip(i - 1))) continue;
    if (wallStart < 0) wallStart = i;
    wallEnd = i;
    const p = position(i, wallOff, wallRelY);
    const q = position(i - 1, wallOff, wallRelY);
    batch.beam(batch._concrete ?? batch.concrete, p, q, wallThick);
    const baseY = p.y - wallRelY;
    const qBaseY = q.y - wallRelY;
    if (topCapRelY != null) {
      batch.beam(batch._concrete ?? batch.concrete, p.clone().setY(baseY + topCapRelY), q.clone().setY(qBaseY + topCapRelY), topCapThick);
    }
    batch.beam(
      batch._rails ?? batch.rails,
      p.clone().setY(baseY + railRelY),
      q.clone().setY(qBaseY + railRelY),
      railThick,
    );
    if (i % 3 === 0) {
      batch.beam(
        batch._rails ?? batch.rails,
        p.clone().setY(baseY + postBotRelY),
        p.clone().setY(baseY + postTopRelY),
        postThick,
      );
    }
  }
  return { wallStart, wallEnd };
}

/** Build concrete pit wall barrier beams/rails with explicit material arguments. */
export function emitPitWallBeams(batch, concrete, rails, path, position, opts) {
  batch._concrete = concrete;
  batch._rails = rails;
  const res = buildPitWall(batch, path, position, opts);
  delete batch._concrete;
  delete batch._rails;
  return res;
}

/** Build Pit Entry 80 km/h speed limit signs, markings, and Pit Exit signal lights. */
export function buildPitSpeedSigns(root, batch, path, position, {
  entryIdx,
  exitIdx,
  wallOff,
  wallSignOffset = -0.1,
  surfaceOff,
  lineMat,
  railsMat,
  darkMat,
  ptOffset = -0.2,
  lineLen = 6.2,
  lineW = 0.45,
  postW = 0.14,
  discRadius = 0.42,
  boxW = 0.56,
  boxH = 1.05,
  boxD = 0.30,
  faceShift = 0.16,
  lampRadius = 0.18,
  lampEmissive = 2.2,
}) {
  const speedTex = canvasTex(128, 128, (cx) => {
    cx.fillStyle = '#ffffff';
    cx.beginPath();
    cx.arc(64, 64, 60, 0, Math.PI * 2);
    cx.fill();
    cx.strokeStyle = '#d4001a';
    cx.lineWidth = 14;
    cx.beginPath();
    cx.arc(64, 64, 52, 0, Math.PI * 2);
    cx.stroke();
    cx.fillStyle = '#111111';
    cx.font = 'bold 52px Arial, sans-serif';
    cx.textAlign = 'center';
    cx.textBaseline = 'middle';
    cx.fillText('80', 64, 68);
  });
  const speedMat = floodlit(
    new THREE.MeshStandardMaterial({ map: speedTex, transparent: true, alphaTest: 0.5, side: THREE.DoubleSide }),
    0.85,
  );

  for (const [k, isExit] of [[entryIdx, false], [exitIdx, true]]) {
    if (k < 0) continue;
    const pt = position(k, ptOffset, surfaceOff + 0.04);
    const yaw = Math.atan2(path.tan[k].x, path.tan[k].z);
    const speedLine = new THREE.Mesh(new THREE.PlaneGeometry(lineLen, lineW).rotateX(-Math.PI / 2), lineMat);
    speedLine.position.copy(pt);
    speedLine.rotation.y = yaw + Math.PI / 2;
    root.add(asGround(speedLine, -0.96));

    const sp = position(k, wallOff + wallSignOffset, surfaceOff);
    batch.box(railsMat, sp.x, sp.y + 1.35, sp.z, postW, 2.7, postW);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(discRadius, 24), speedMat);
    disc.position.set(sp.x, sp.y + 2.65, sp.z);
    disc.rotation.y = yaw + Math.PI;
    root.add(disc);

    if (isExit) {
      const greenOn = lampMat('#09421c', '#26ff6e', lampEmissive, { roughness: 0.25 });
      const redOff = std('#3b0e0e', { roughness: 0.35 });
      batch.box(darkMat, sp.x, sp.y + 3.45, sp.z, boxW, boxH, boxD);
      const faceX = sp.x - path.tan[k].x * faceShift;
      const faceZ = sp.z - path.tan[k].z * faceShift;
      const gLamp = new THREE.Mesh(new THREE.CircleGeometry(lampRadius, 16), greenOn);
      gLamp.position.set(faceX, sp.y + 3.22, faceZ);
      gLamp.rotation.y = yaw + Math.PI;
      const rLamp = new THREE.Mesh(new THREE.CircleGeometry(lampRadius, 16), redOff);
      rLamp.position.set(faceX, sp.y + 3.68, faceZ);
      rLamp.rotation.y = yaw + Math.PI;
      root.add(gLamp, rLamp);
    }
  }
}

/** Build ground-anchored FIA start-light signal gantry spanning the start straight. */
export function buildStartGantry(scene, track, index, getGround, {
  name,
  sidePad = [2.1, 2.1],
  beamY = 6.75,
  colSize = [0.52, 0.68],
  plinthSize = [0.86, 1.24, 0.96],
  endCaps = [0.64, 1.08, 0.78],
  beamSize = [1.0, 1.06, 0.88],
  capW = 1.1,
  topCap = [0.15, 0.96],
  botCap = [0.14, 0.96],
  stripSize = [1.1, 0.05, 0.20, 0.65],
  lightStep = 1.24,
  boxSize = [0.88, 0.64, 0.58],
  facePlate = [0.80, 0.56, 0.30],
  ledRadius = 0.10,
  ledOffX = 0.17,
  ledOffY = 0.13,
  ledZ = -0.32,
  lightDropY = 1.0,
  steelHex = '#d2d7de',
  darkHex = '#1d2228',
  redHousingHex = '#c41620',
  bannerTitle,
  bannerBottomColor = '#ffffff',
  bannerFont = '800 50px "Helvetica Neue", Arial, sans-serif',
  bannerTextYOffset = 1,
  bannerFlood = 0.78,
  bannerSize = [0.7, 0.92, 0.455],
}) {
  const N = track.N;
  const p = track.pts[index];
  const n = track.nor[index];
  const prev = track.pts[(index - 1 + N) % N];
  const next = track.pts[(index + 1) % N];
  const slope = next.clone().sub(prev).normalize();
  const upVec = new THREE.Vector3().crossVectors(slope, n).normalize();
  if (upVec.y < 0) upVec.negate();

  const root = new THREE.Group();
  root.name = name;
  root.position.copy(p);
  root.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(n, upVec, slope));

  const hw = track.widthAt(index);
  const negOff = -(hw + sidePad[0]);
  const posOff = hw + sidePad[1];
  const span = posOff - negOff;
  const midX = (negOff + posOff) * 0.5;

  const steel = std(steelHex, { metalness: 0.55, roughness: 0.34 }, 0.35);
  const dark = std(darkHex, { roughness: 0.45, metalness: 0.40 }, 0.25);
  const redHousing = std(redHousingHex, { roughness: 0.44 }, 0.44);
  const redLed = lampMat('#420a0a', '#ff1d12', 2.4, { roughness: 0.2 });
  const floodStrip = lampMat('#e8f0f8', '#fff0d4', 1.4, { roughness: 0.25 });

  const batch = meshBatch(root);
  for (const xCol of [negOff, posOff]) {
    const wp = root.localToWorld(new THREE.Vector3(xCol, 0, 0));
    const footY = Math.min(-0.6, getGround(wp.x, wp.z) - p.y - 0.5);
    const colH = beamY + 0.5 - footY;
    batch.box(steel, xCol, footY + colH / 2, 0, colSize[0], colH, colSize[1]);
    batch.box(dark, xCol, footY + plinthSize[1] * 0.5, 0, plinthSize[0], plinthSize[1], plinthSize[2]);
    batch.box(redHousing, xCol, beamY - 0.5, 0, endCaps[0], endCaps[1], endCaps[2]);
  }
  batch.box(dark, midX, beamY, 0, span + beamSize[0], beamSize[1], beamSize[2]);
  batch.box(steel, midX, beamY + (beamSize[1] * 0.5 + topCap[0] * 0.3), 0, span + capW, topCap[0], topCap[1]);
  batch.box(steel, midX, beamY - (beamSize[1] * 0.5 + botCap[0] * 0.3), 0, span + capW, botCap[0], botCap[1]);
  batch.box(floodStrip, midX, beamY - stripSize[3], 0, span - stripSize[0], stripSize[1], stripSize[2]);

  for (let i = -2; i <= 2; i++) {
    const lx = i * lightStep;
    batch.box(dark, lx, beamY - lightDropY, 0, boxSize[0], boxSize[1], boxSize[2]);
    batch.box(redHousing, lx, beamY - lightDropY, -facePlate[2], facePlate[0], facePlate[1], 0.04);
    for (const dy of [-ledOffY, ledOffY]) {
      for (const dx of [-ledOffX, ledOffX]) {
        batch.add(
          redLed,
          new THREE.CylinderGeometry(ledRadius, ledRadius, 0.06, 14)
            .rotateX(Math.PI / 2)
            .translate(lx + dx, beamY - lightDropY + dy, ledZ),
        );
      }
    }
  }
  batch.flush();

  const bannerTex = canvasTex(1024, 128, (c, w, h) => {
    c.fillStyle = '#12161d';
    c.fillRect(0, 0, w, h);
    c.fillStyle = '#d4001a';
    c.fillRect(0, 0, w, 14);
    c.fillStyle = bannerBottomColor;
    c.fillRect(0, h - 14, w, 14);
    c.fillStyle = '#ffffff';
    c.font = bannerFont;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(bannerTitle, w / 2, h / 2 + bannerTextYOffset, w - 40);
  });
  const bannerMat = floodlit(new THREE.MeshStandardMaterial({ map: bannerTex, roughness: 0.45 }), bannerFlood);
  for (const [zSide, yaw] of [[-bannerSize[2], Math.PI], [bannerSize[2], 0]]) {
    const face = new THREE.Mesh(new THREE.PlaneGeometry(span - bannerSize[0], bannerSize[1]), bannerMat);
    face.position.set(midX, beamY, zSide);
    face.rotation.y = yaw;
    root.add(face);
  }

  scene.add(root);
  return root;
}

/** Emit segmented horizontal boxes along X so long garage geometry smoothly conforms to curves or slopes. */
export function emitLongBox(body, mat, xCenter, y, z, spanX, h, d, maxSeg) {
  const count = Math.max(1, Math.ceil(spanX / maxSeg));
  const segW = spanX / count;
  const x0 = xCenter - spanX * 0.5;
  for (let s = 0; s < count; s++) {
    body.box(mat, x0 + (s + 0.5) * segW, y, z, segW + 0.02, h, d);
  }
}

/** Offset local Y vertices (or PlaneGeometry position) along pit frontage slope. */
export function drapeGroupY(group, yAtX) {
  for (const child of group.children) {
    if (!child.isMesh || !child.geometry) continue;
    if (child.geometry.type === 'PlaneGeometry') {
      child.position.y += yAtX(child.position.x);
    } else {
      const posAttr = child.geometry.attributes.position;
      for (let i = 0; i < posAttr.count; i++) {
        posAttr.setY(i, posAttr.getY(i) + yAtX(posAttr.getX(i)));
      }
      posAttr.needsUpdate = true;
      child.geometry.computeBoundingBox();
      child.geometry.computeBoundingSphere();
    }
  }
}

/** Emit structural bay columns, team color headers, closed roller shutters, and apron curbs. */
export function emitPitBayGrid(body, garages, {
  bays,
  length,
  bayWidth,
  depth,
  dark,
  rails,
  concrete,
  teamColors,
  mullionThick = [0.24, 4.54, 0.34],
  mullionY = 2.27,
  mullionZ = 0.02,
  upperMullion = { y: 7.65, frontZ: -0.15, rearZ: 0.15, w: 0.09, h: 3.66, d: 0.13, rearStep: 2 },
  stripe = { y: 4.29, z: -0.16, pad: 0.28, h: 0.30, d: 0.13 },
  curb = { y: -0.045, z: -0.23, pad: 0.24, h: 0.09, d: 0.50 },
  shutter = { y: 2.01, z: 0.02, pad: 0.27, h: 4.02, d: 0.15, slatStart: 0.24, slatEnd: 3.90, slatStep: 0.22, slatZ: -0.06, slatH: 0.024, slatD: 0.02 },
  endMullions = true,
  nonTeamSign = null,
}) {
  const isTeamSlot = (slot) => typeof slot === 'object' && slot !== null;
  for (const [i, slot] of bays.entries()) {
    const x = (i + 0.5) * bayWidth;
    const isTeam = isTeamSlot(slot);
    body.box(rails, i * bayWidth, mullionY, mullionZ, mullionThick[0], mullionThick[1], mullionThick[2]);
    if (upperMullion) {
      body.box(rails, i * bayWidth, upperMullion.y, upperMullion.frontZ, upperMullion.w, upperMullion.h, upperMullion.d);
      if (upperMullion.rearZ != null && i % (upperMullion.rearStep ?? 2) === 0) {
        body.box(rails, i * bayWidth, upperMullion.y, depth + upperMullion.rearZ, upperMullion.w, upperMullion.h, upperMullion.d);
      }
    }
    body.box(isTeam ? teamColors.get(slot) : dark, x, stripe.y, stripe.z, bayWidth - stripe.pad, stripe.h, stripe.d);

    if (!isTeam) {
      if (slot === 'WALKWAY') {
        body.box(dark, x, 2.2, 2.4, bayWidth - 0.4, 4.3, 4.8);
      } else if (shutter) {
        body.box(rails, x, shutter.y, shutter.z, bayWidth - shutter.pad, shutter.h, shutter.d);
        if (shutter.slats !== false) {
          for (let y = shutter.slatStart; y < shutter.slatEnd; y += shutter.slatStep) {
            body.box(dark, x, y, shutter.slatZ, bayWidth - (shutter.slatPad ?? 0.30), shutter.slatH, shutter.slatD);
          }
        }
      }
      if (nonTeamSign && garages) {
        const tag = sign(slot, bayWidth - (nonTeamSign.pad ?? 0.65), nonTeamSign.h ?? 0.44, nonTeamSign.bg ?? '#232830');
        tag.position.set(x, nonTeamSign.y ?? 4.24, nonTeamSign.z ?? -0.22);
        tag.rotation.y = Math.PI;
        garages.add(tag);
      }
    }
    if (curb) {
      body.box(concrete, x, curb.y, curb.z, bayWidth - curb.pad, curb.h, curb.d);
    }
  }
  if (endMullions) {
    body.box(rails, length, mullionY, mullionZ, mullionThick[0], mullionThick[1], mullionThick[2]);
    if (upperMullion) {
      body.box(rails, length, upperMullion.y, upperMullion.frontZ, upperMullion.w, upperMullion.h, upperMullion.d);
      if (upperMullion.rearZ != null) {
        body.box(rails, length, upperMullion.y, depth + upperMullion.rearZ, upperMullion.w, upperMullion.h, upperMullion.d);
      }
    }
  }
}

/**
 * Emit overhead team nameplate signs, pit-stop working lane markings, and collect console spots,
 * then invoke buildPitConsoles when consoleSpots is non-empty.
 */
export function buildTeamStopsAndConsoles({
  root,
  garages,
  bays,
  bayWidth,
  laneAt,
  joins,
  path,
  position,
  trackPoints,
  dark,
  rails,
  offset,
  surfaceY,
  prefix,
  trackLabel,
  seed = 2026,
  useShortLabels = true,
  logoBg = '#252b30',
  logoWPad = 0.40,
  logoH = 0.52,
  logoY = 4.24,
  logoZ = -0.245,
  spanCenteredLogo = false,
  minLaneD = 3.5,
  joinTol = 0.45,
  consolePath = path,
  beforeConsoles = null,
  onTeam = null,
}) {
  const consoleSpots = [];
  for (const team of TEAMS) {
    const first = bays.indexOf(team);
    const last = bays.lastIndexOf(team);
    if (first < 0) continue;
    const centerBay = Math.floor((first + last) / 2);
    const x = (centerBay + 0.5) * bayWidth;
    const spanCx = ((first + last + 1) * 0.5) * bayWidth;
    const spanW = (last - first + 1) * bayWidth;
    const labelText = pitTeamLabel(team, useShortLabels);
    const logoX = spanCenteredLogo ? spanCx : x;

    if (logoH > 0) {
      const logo = sign(labelText, bayWidth - logoWPad, logoH, logoBg);
      logo.position.set(logoX, logoY, logoZ);
      logo.rotation.y = Math.PI;
      garages.add(logo);
    }

    const custom = onTeam?.({ team, first, last, x, spanCx, spanW, labelText, consoleSpots });
    if (custom === false || !laneAt) continue;

    const front = garages.localToWorld(new THREE.Vector3(logoX, 0, 0));
    const lane = laneAt(front.x, front.z);
    if (!lane || lane.d < minLaneD) continue;
    custom?.onLane?.(lane);
    if (!joins(lane.i, offset, joinTol)) consoleSpots.push({ team, i: lane.i });
  }

  beforeConsoles?.();
  if (consoleSpots.length) {
    buildPitConsoles({
      root,
      spots: consoleSpots,
      path: consolePath,
      position,
      trackPoints,
      trackLabel,
      dark,
      steel: rails,
      offset,
      surfaceY,
      prefix,
      seed,
    });
  }
  return consoleSpots;
}
