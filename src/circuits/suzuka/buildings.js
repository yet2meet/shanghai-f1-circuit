import { buildFootprints as buildVenueFootprints } from '../../kits/building-kit.js';

const features = {
  184415318: { type: 'tower', name: 'WEST CONTROL' },
  184423963: { type: 'office' },
  184429429: { type: 'office', name: 'MEDICAL CENTRE' },
  184430907: { type: 'office', name: 'CENTER HOUSE' },
  184430909: { type: 'office' },
  184430911: { type: 'office' },
  465595141: { type: 'hotel', name: 'SUZUKA CIRCUIT HOTEL' },
  466925741: { type: 'office', name: 'TRAFFIC EDUCATION CENTER' },
  466813342: { type: 'hall' },
};

const canopyIds = new Set([466005785, 465595105]);

export function buildFootprints(scene, buildings, heightAt) {
  return buildVenueFootprints(scene, buildings, heightAt, {
    name: 'suzuka-buildings',
    features,
    entranceId: 466005760,
    entranceTitle: 'SUZUKA CIRCUIT',
    canopyIds,
  });
}
