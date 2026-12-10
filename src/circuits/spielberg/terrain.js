import * as THREE from 'three';
import { createDemTerrain } from '../../kits/terrain-kit.js';
import { loadTerrainBin } from '../../engine/circuit-data.js';

const [terrainData, farData] = await Promise.all([
  loadTerrainBin('at', 'terrain.bin'),
  loadTerrainBin('at', 'far-terrain.bin'),
]);

const VALLEY_TINT = new THREE.Color('#667e46');
const MEADOW_TINT = new THREE.Color('#5a753f');
const HILL_TINT = new THREE.Color('#445c32');
const PEAK_TINT = new THREE.Color('#394c2c');
const SLOPE_TINT = new THREE.Color('#6f6e54');

function shadeTerrainVertex(y, ny, out) {
  if (y < 0) {
    out.copy(MEADOW_TINT).lerp(VALLEY_TINT, THREE.MathUtils.clamp(-y / 16, 0, 1));
  } else if (y < 75) {
    out.copy(MEADOW_TINT).lerp(HILL_TINT, THREE.MathUtils.clamp(y / 75, 0, 1));
  } else {
    out.copy(HILL_TINT).lerp(PEAK_TINT, THREE.MathUtils.clamp((y - 75) / 180, 0, 1));
  }
  const steep = THREE.MathUtils.clamp((0.92 - ny) / 0.25, 0, 0.55);
  out.lerp(SLOPE_TINT, steep);
}

const terrain = createDemTerrain({
  terrainData,
  farData,
  shadeVertex: shadeTerrainVertex,
  namePrefix: 'spielberg',
  nearMat: { roughness: 0.94, detailSize: 18, detailK: 0.28 },
  farMat: { roughness: 0.96, detailSize: 42, detailK: 0.18 },
});

export const { groundAt, slopeAt, buildTerrain, buildFarTerrain } = terrain;
