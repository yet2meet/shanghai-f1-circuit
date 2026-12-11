// Async loader & binary decoder for externalized circuit datasets in public/circuits/<id>/.
const cache = new Map();

function readAsset(relPath, binary) {
  if (!cache.has(relPath)) {
    const loader = globalThis.__CIRCUIT_DATA_FETCH__;
    const pending = (
      loader
        ? Promise.resolve(loader(relPath, binary))
        : fetch(`./${relPath}`).then((res) => {
            if (!res.ok) throw new Error(`Failed to load ./${relPath} (${res.status})`);
            return binary ? res.arrayBuffer() : res.json();
          })
    ).catch((err) => {
      cache.delete(relPath);
      throw err;
    });
    cache.set(relPath, pending);
  }
  return cache.get(relPath);
}

/** Decode lossless 16-byte header + shifted Int16Array terrain elevation grid. */
export function decodeTerrainBin(buffer) {
  const view = new DataView(buffer);
  const xmin = view.getInt16(0, true);
  const nmin = view.getInt16(2, true);
  const step = view.getUint16(4, true);
  const w = view.getUint16(6, true);
  const h = view.getUint16(8, true);
  const scale = view.getUint16(10, true);
  const base = view.getInt32(12, true);
  const elev = new Int16Array(buffer, 16, w * h);
  return { xmin, nmin, step, w, h, scale, base, elev };
}

export function loadCircuitJson(circuitId, file = 'map-data.json') {
  return readAsset(`circuits/${circuitId}/${file}`, false);
}

export function loadTerrainBin(circuitId, file = 'terrain.bin') {
  return readAsset(`circuits/${circuitId}/${file}`, true).then(decodeTerrainBin);
}

const CIRCUIT_ASSETS = {
  mc: [['map-data.json', false], ['terrain.bin', true], ['far-terrain.bin', true]],
  at: [['map-data.json', false], ['terrain.bin', true], ['far-terrain.bin', true]],
  au: [['map-data.json', false]],
  lv: [['map-data.json', false]],
  ae: [['map-data.json', false]],
  jp: [['map-data.json', false]],
  it: [['map-data.json', false]],
  gb: [['osm-data.json', false]],
};

/** Parallel prefetch of externalized binary terrain & map JSON for a circuit id. */
export function prefetchCircuitAssets(id) {
  const list = CIRCUIT_ASSETS[id];
  if (!list) return Promise.resolve();
  return Promise.all(list.map(([file, binary]) => readAsset(`circuits/${id}/${file}`, binary)));
}
