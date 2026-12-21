// The canyon itself: a curving river, banded rock walls, flat-topped mesas,
// a dirt airstrip on the canyon floor, and the three mail missions.
import { makeRng, noise2, clamp, smoothstep } from './rng.js';

// The river (and the mail route) snakes north along +z.
export function riverX(z) {
  return 260 * Math.sin(z * 0.0009) + 120 * Math.sin(z * 0.0023 + 1.7);
}

// Dirt strip beside the river at the far end of the route, heading north.
export const STRIP = (() => {
  const z = 3850;
  return { x: riverX(z) + 185, z, len: 560, wid: 48, alt: 16 };
})();

// Terrain height in metres. Cheap enough to sample thousands of times a frame.
export function terrainH(x, z) {
  const d = Math.abs(x - riverX(z));
  const wall = smoothstep(95, 540, d);
  let h = 4 + Math.pow(wall, 1.35) * 235;
  // Flat-topped mesas away from the river.
  const mesaN = noise2(x * 0.00055 + 9, z * 0.00055, 3);
  h += smoothstep(0.52, 0.72, mesaN) * 85 * wall;
  // Rolling benches and rocky detail on the walls.
  h += (noise2(x * 0.0035, z * 0.0035, 5) - 0.5) * 46 * wall;
  h += (noise2(x * 0.02, z * 0.02, 7) - 0.5) * 7 * (0.25 + wall);
  // The world keeps rising toward the horizon so the canyon feels enclosed.
  h += smoothstep(950, 2800, d) * 190;
  h += smoothstep(5200, 7000, Math.abs(z - 1600)) * 160;
  // Flatten the airstrip apron.
  const sx = Math.abs(x - STRIP.x), sz = Math.abs(z - STRIP.z);
  const flat = (1 - smoothstep(STRIP.wid * 0.9, STRIP.wid * 2.6, sx)) *
               (1 - smoothstep(STRIP.len * 0.55, STRIP.len * 0.95, sz));
  if (flat > 0) h = h * (1 - flat) + STRIP.alt * flat;
  return h;
}

// Rock colour by height band + slope: sandy floor, red/orange strata,
// pale caprock, dry sage on the mesa tops.
export function terrainColor(h, slope, x, z) {
  const band = Math.sin(h * 0.16 + noise2(x * 0.01, z * 0.01, 11) * 2.2);
  let r, g, b;
  if (h < 14) { r = 196; g = 152; b = 102; }              // sandy floor
  else if (h < 60) { r = 178; g = 104; b = 66; }          // lower red rock
  else if (h < 150) { r = 196 + band * 17; g = 116 + band * 12; b = 70; }
  else if (h < 250) { r = 205 + band * 20; g = 140 + band * 14; b = 92; }
  else { r = 172; g = 138; b = 96; }                      // caprock / mesa top
  if (h > 235 && slope < 0.35) { r = 132; g = 128; b = 84; } // dry grass tops
  if (slope > 0.85) { r *= 0.82; g *= 0.78; b *= 0.8; }   // shadowed steep faces
  const v = 0.965 + noise2(x * 0.05, z * 0.05, 13) * 0.07;
  return [clamp(r * v, 0, 255), clamp(g * v, 0, 255), clamp(b * v, 0, 255)];
}

export const MISSIONS = [
  {
    name: 'Mission 1 · First Light Post',
    short: 'First Light Post',
    brief: 'Six mail rings down the canyon, then put her down on the dirt strip by the river. Gentle air, full tank.',
    rings: 6, ringR: 30, fuel: 100, wind: 0, gust: 0, par: 150,
  },
  {
    name: 'Mission 2 · Canyon Slalom',
    short: 'Canyon Slalom',
    brief: 'Nine tighter rings, offset from the river line, with a steady crosswind off the west wall. Watch your drift.',
    rings: 9, ringR: 24, fuel: 85, wind: 3.2, gust: 0.6, par: 190,
  },
  {
    name: 'Mission 3 · Dusk Express',
    short: 'Dusk Express',
    brief: 'Twelve rings, half a tank, and gusts rolling off the mesas. The mail must get through before dark.',
    rings: 12, ringR: 22, fuel: 62, wind: 3.8, gust: 1.6, par: 230,
  },
];

// Ring gates along the river, seeded per mission so layouts are stable.
export function buildRings(missionIdx, seed) {
  const m = MISSIONS[missionIdx];
  const rng = makeRng(seed * 7919 + missionIdx * 104729 + 17);
  const rings = [];
  const z0 = 420, z1 = 2850;
  for (let i = 0; i < m.rings; i++) {
    const z = z0 + (z1 - z0) * (m.rings === 1 ? 0 : i / (m.rings - 1));
    const spread = [40, 85, 75][missionIdx];
    const x = riverX(z) + (rng() * 2 - 1) * spread;
    const y = 116 + rng() * 56 + (i % 3) * 10;
    rings.push({ x, y, z, r: m.ringR, state: 'pending' }); // pending|hit|missed
  }
  return rings;
}

// Scattered set dressing: cottonwoods by the river, cacti and rocks on the
// benches, a few ranch buildings near the strip. Seeded once per seed.
export function buildScenery(seed) {
  const rng = makeRng(seed * 31 + 5);
  const items = [];
  for (let z = -700; z < 4300; z += 46) {
    const rx = riverX(z);
    if (rng() < 0.85) items.push({ kind: 'tree', x: rx + 34 + rng() * 55, z: z + rng() * 30, s: 0.8 + rng() * 0.9 });
    if (rng() < 0.7) items.push({ kind: 'tree', x: rx - 34 - rng() * 55, z: z + rng() * 30, s: 0.8 + rng() * 0.9 });
    if (rng() < 0.8) {
      const side = rng() < 0.5 ? -1 : 1;
      items.push({ kind: 'cactus', x: rx + side * (150 + rng() * 420), z: z + rng() * 40, s: 0.7 + rng() * 0.8 });
    }
    if (rng() < 0.55) {
      const side = rng() < 0.5 ? -1 : 1;
      items.push({ kind: 'rock', x: rx + side * (110 + rng() * 500), z: z + rng() * 40, s: 0.6 + rng() * 1.6 });
    }
  }
  // Ranch buildings + water tower beside the strip.
  items.push({ kind: 'hangar', x: STRIP.x + 85, z: STRIP.z - 120, s: 1 });
  items.push({ kind: 'house', x: STRIP.x + 95, z: STRIP.z + 40, s: 1 });
  items.push({ kind: 'house', x: STRIP.x + 80, z: STRIP.z + 130, s: 0.85 });
  items.push({ kind: 'tower', x: STRIP.x - 70, z: STRIP.z + 190, s: 1 });
  for (const it of items) it.y = terrainH(it.x, it.z);
  return items;
}

// Puffy sunset clouds, parked high over the canyon.
export function buildClouds(seed) {
  const rng = makeRng(seed * 131 + 7);
  const clouds = [];
  for (let i = 0; i < 42; i++) {
    clouds.push({
      x: (rng() * 2 - 1) * 2600,
      y: 620 + rng() * 420,
      z: -1200 + rng() * 7200,
      s: 130 + rng() * 260,
      puff: 3 + Math.floor(rng() * 4),
      seed: rng() * 100,
    });
  }
  return clouds;
}
