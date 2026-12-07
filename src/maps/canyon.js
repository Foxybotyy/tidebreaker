// Sunset Canyon (rebuilt). Golden hour on a river sunk 70 m into a sandstone
// plateau, modelled on Glen Canyon / Horseshoe Bend: the hero section is a
// 260-degree horseshoe loop around a giant butte. The shortcut is an
// Antelope-style slot canyon cut straight through the butte's shoulder:
// narrow, twisting, dim, with beams of light falling from the crack above.
// Points are in metres (scale 1). Flat river: the water is level everywhere.

const B = { x: 0, z: 130 }; // butte centre, horseshoe radius 150
const R = 150;
const loop = (a) => [Math.round(B.x + R * Math.cos((a * Math.PI) / 180)), Math.round(B.z + R * Math.sin((a * Math.PI) / 180))];

export default {
  id: 'canyon',
  name: 'Sunset Canyon',
  style: 'canyon',
  scale: 1,
  extent: 440,
  laps: 3,
  plateau: 74, // rim height above the river
  outsideHeight: 74,
  butte: { x: B.x, z: B.z, r: 108, drop: 10 }, // butte top sits a little below the rim
  mesas: [
    { x: 330, z: 330, r: 70, h: 26 },
    { x: -350, z: 310, r: 60, h: 34 },
    { x: 370, z: 40, r: 45, h: 20 },
    { x: -380, z: -60, r: 40, h: 24 },
  ],

  seabed: { lagoon: -6, deep: -14, deepStart: 4000, deepEnd: 5000 },
  islands: [],

  track: {
    halfWidth: 18,
    carveDepth: -4.5,
    bank: 22, // shelf + green shore + talus + sheer cliff
    startFrac: 0,
    points: [
      // north straight (start), heading east
      [-180, -356], [-60, -356], [60, -358], [180, -350],
      // north-east sweeper and the run down to the bend
      [300, -295], [348, -195], [305, -112], [205, -68],
      // the horseshoe: clockwise round the butte
      loop(-35), loop(0), loop(45), loop(90), loop(135), loop(180), loop(215),
      // out through the neck and round the west side
      [-115, -50], [-185, -135], [-290, -180], [-352, -268], [-310, -342],
    ],
  },

  // Antelope-style slot through the butte's north shoulder
  shortcut: {
    halfWidth: 6.5,
    depth: -4,
    bank: 3,
    // branches off the loop's inner bank at a shallow angle, snakes across the
    // butte and rejoins on the far side: shorter than the loop, but narrow and
    // twisting, so it only pays (2-3 s) if you dare carry speed through it
    points: [
      [126, 62], [123, 92], [106, 123], [72, 145], [30, 137], [-10, 150],
      [-50, 137], [-86, 147], [-110, 124], [-126, 94], [-129, 62],
    ],
    rocks: [
      { at: 0.38, side: 0.55, r: 1.8 },
      { at: 0.66, side: -0.55, r: 1.8 },
    ],
  },

  swell: { dir: [1, 0], a: 0, b: 1, base: 1, extra: 0 },
  waves: [
    { dir: 20, length: 14, amp: 0.12 },
    { dir: -50, length: 9, amp: 0.08 },
    { dir: 95, length: 6, amp: 0.04 },
    { dir: -120, length: 4, amp: 0.02 },
  ],
  steepness: 0.45,

  // fractions are filled in against the measured layout (see tools/sim.mjs)
  ramps: [
    { at: 0.09, offset: 0, length: 14, width: 10, h0: -0.9, h1: 2.4 },
  ],
  itemRows: [0.15, 0.32, 0.8, 0.9],
  boostPads: [
    { path: 'track', at: 0.11, offset: 6 },
    { path: 'track', at: 0.11, offset: -6 },
    { path: 'track', at: 0.5, offset: 0 },
    { path: 'shortcut', at: 0.9, offset: 0 },
  ],
  checkpoints: [0.2, 0.75],

  colors: {
    // Lake Powell: deep blue-teal channel tinted jade by the red walls, luminous
    // turquoise over pale sand, haze is warm dust (tan, not grey)
    deep: '#0f4f60',
    shallow: '#4cc7b3',
    sandWater: '#c9a878',
    depthRange: [1.0, 4.0, 4.5], // the channel is only ~4.5 m deep
    fog: '#dcae86',
  },
  lighting: {
    hdri: 'kloppenheim_06_puresky', // photographed golden-hour sky; the sun follows it
    grade: { warm: 1, contrast: 1.08, sat: 1.12, vignette: 0.3 },
    waterRefl: 1.0, // walls in shade: the mirror image can be strong
    hdriIntensity: 1.2,
    sunMinElevation: 14,
    keepFogColor: true, // warm canyon dust haze
    envIntensity: 0.7,
    exposure: 0.72,
    fogDensity: 0.0011, // thin dry-air dust haze (visibility 50+ km on the real thing, shortened for depth)
    hemiSky: '#6f93c8', // cool blue skylight in the shade (reads against the orange rock)
    hemiGround: '#c26a3a', // warm bounce off sunlit sandstone
    hemiIntensity: 0.5,
    sunColor: '#ffad60', // low golden-hour sun
    sunIntensity: 3.9,
    skyTop: '#3c5f9a',
    skyHorizon: '#f4b27a',
    waterSunColor: '#ffc088',
    bloom: { strength: 0.26, radius: 0.6, threshold: 1.0 },
    sky: { turbidity: 6, rayleigh: 2.0, mie: 0.006, mieG: 0.86 },
    shadowExtent: 200,
  },
  sun: { elevation: 15, azimuth: 235 }, // low and warm: lights the upper cliffs
};
