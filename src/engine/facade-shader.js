import * as THREE from 'three';
import { canvasTex, night } from './util.js';

/**
 * Draw a symmetric daytime window grid matching the procedural facade pane mask
 * (14% top/bottom spandrels, 11% left/right mullions per cell).
 */
export function drawFacadeGrid(c, w, h, wallCol, spandrelCol, glassCol, mullionCol, cols = 4, rows = 8) {
  c.fillStyle = wallCol;
  c.fillRect(0, 0, w, h);
  const cw = w / cols, ch = h / rows;
  for (let r = 0; r < rows; r++) {
    c.fillStyle = spandrelCol;
    c.fillRect(0, r * ch, w, ch * 0.14);
    c.fillRect(0, r * ch + ch * 0.86, w, ch * 0.14);
    for (let col = 0; col < cols; col++) {
      c.fillStyle = mullionCol;
      c.fillRect(col * cw, r * ch + ch * 0.14, cw, ch * 0.72);
      c.fillStyle = glassCol;
      c.fillRect(col * cw + cw * 0.11, r * ch + ch * 0.16, cw * 0.78, ch * 0.68);
    }
  }
}

/**
 * Shared architectural facade material with meter-scale per-wall UVs,
 * non-repeating procedural night lighting, office/hotel floor-sync diversity,
 * and fwidth(cell) far-zoom anti-flicker pre-filtering.
 * All instances share a single compiled WebGL program key ('city-procedural-facade').
 */
export function createProceduralFacade({
  bayW = 3.6,
  floorH = 3.4,
  drawDay,
  density = 0.48,
  glow = 0.12,
  gain = 1.4,
  ribbon = 0.0,
  floorSync = 0.0,
  colA = '#ffd89e',
  colB = '#fff4de',
  colC = '#ffbe68',
  roughness = 0.65,
  metalness = 0.15,
}) {
  const tw = bayW * 4;
  const th = floorH * 8;
  const day = canvasTex(256, 512, (c, w, h) => drawDay(c, w, h));
  day.wrapS = day.wrapT = THREE.RepeatWrapping;
  day.repeat.set(1 / tw, 1 / th);

  const mat = new THREE.MeshStandardMaterial({ map: day, roughness, metalness });
  const cA = new THREE.Color(colA);
  const cB = new THREE.Color(colB);
  const cC = new THREE.Color(colC);

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = night;
    shader.uniforms.uCellSize = { value: new THREE.Vector2(bayW, floorH) };
    shader.uniforms.uDensity = { value: density };
    shader.uniforms.uGlow = { value: glow };
    shader.uniforms.uGain = { value: gain };
    shader.uniforms.uRibbon = { value: ribbon };
    shader.uniforms.uFloorSync = { value: floorSync };
    shader.uniforms.uColA = { value: cA };
    shader.uniforms.uColB = { value: cB };
    shader.uniforms.uColC = { value: cC };

    shader.vertexShader = `varying vec2 vMeterUV;\n${shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\nvMeterUV = uv;',
    )}`;
    shader.fragmentShader = `
      varying vec2 vMeterUV;
      uniform float uNight;
      uniform vec2 uCellSize;
      uniform float uDensity;
      uniform float uGlow;
      uniform float uGain;
      uniform float uRibbon;
      uniform float uFloorSync;
      uniform vec3 uColA;
      uniform vec3 uColB;
      uniform vec3 uColC;
      float cityHash21(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }
      ${shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        if (uNight > 0.0) {
          totalEmissiveRadiance += diffuseColor.rgb * uNight * uGlow;
          vec2 cell = vMeterUV / uCellSize;
          vec2 fw = fwidth(cell);
          float aaBlend = smoothstep(0.32, 1.75, max(fw.x, fw.y));
          vec2 cellId = floor(cell);
          vec2 cellF = fract(cell);

          float paneX = uRibbon > 1.5
            ? smoothstep(0.05, 0.10, cellF.x) * (1.0 - smoothstep(0.90, 0.95, cellF.x))
            : uRibbon > 0.5
              ? smoothstep(0.02, 0.05, cellF.x) * (1.0 - smoothstep(0.95, 0.98, cellF.x))
              : smoothstep(0.09, 0.14, cellF.x) * (1.0 - smoothstep(0.86, 0.91, cellF.x));
          float paneY = uRibbon > 1.5
            ? smoothstep(0.28, 0.35, cellF.y) * (1.0 - smoothstep(0.65, 0.72, cellF.y))
            : smoothstep(0.12, 0.17, cellF.y) * (1.0 - smoothstep(0.83, 0.88, cellF.y));
          float pane = paneX * paneY;

          float hRoom = cityHash21(cellId);
          float hSuite = cityHash21(vec2(floor(cellId.x / 3.0), cellId.y));
          float hFloor = cityHash21(vec2(floor(cellId.x / 24.0), cellId.y));
          float hCol = cityHash21(vec2(cellId.x, floor(cellId.y / 8.0)));
          float hTemp = cityHash21(cellId + vec2(53.7, 17.3));

          float activeFloor = smoothstep(0.15, 0.52, hFloor);
          float occ = mix(mix(hRoom, hSuite, 0.26), hFloor, uFloorSync);
          float lit = step(1.0 - uDensity * (0.48 + 0.72 * activeFloor), occ);
          float brightness = (0.32 + 0.68 * cityHash21(cellId + vec2(19.1, 41.7))) * (0.82 + 0.18 * hCol);
          float curtain = 0.72 + 0.28 * smoothstep(0.14, 0.86, cellF.y);

          vec3 winCol = mix(uColA, uColB, hTemp);
          if (hTemp > 0.86) winCol = mix(winCol, uColC, 0.65);

          vec3 winLight = winCol * pane * lit * brightness * curtain;
          vec3 avgCol = mix(uColA, uColB, 0.48);
          float avgLit = uDensity * (uRibbon > 1.5 ? 0.18 : uRibbon > 0.5 ? 0.38 : 0.32) * (0.65 + 0.35 * activeFloor);
          float farGain = mix(uGain, min(uGain, 0.88), aaBlend);
          totalEmissiveRadiance += mix(winLight, avgCol * avgLit, aaBlend) * uNight * farGain;
        }`,
      )}`;
  };
  mat.customProgramCacheKey = () => 'city-procedural-facade';
  mat.userData.bayW = bayW;
  mat.userData.floorH = floorH;
  return mat;
}
