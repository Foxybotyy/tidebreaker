// Map 1: Coral Lagoon.
// Authored in "design units"; every x/z (and radius) is multiplied by `scale`
// at load time so the whole layout can be resized without re-authoring.
// +x = east, +z = south (as drawn on the minimap).

export default {
  id: 'lagoon',
  name: 'Coral Lagoon',
  scale: 0.62,
  extent: 600, // half-size of the terrain grid in world metres (after scale)
  laps: 3,

  reefBeds: true, // coral shoals + sandbars beside the channel (terrain._reefW)
  seabed: { lagoon: -7, deep: -26, deepStart: 520, deepEnd: 800 },

  islands: [
    // main volcanic island
    { x: 20, z: 0, rx: 320, rz: 260, h: 34, rot: 0.2, peak: { x: 40, z: -20, r: 140, h: 40 } },
    // land bridge + western peninsula (shortcut canyon cuts through this)
    { x: -330, z: -20, rx: 130, rz: 150, h: 24, rot: 0 },
    { x: -520, z: -20, rx: 200, rz: 265, h: 30, rot: 0.1 },
    // islets inside corners
    { x: 380, z: -180, rx: 60, rz: 50, h: 14, rot: 0.6 },
    { x: 330, z: 190, rx: 55, rz: 45, h: 12, rot: -0.4 },
    // S-bend islets
    { x: -45, z: 435, rx: 60, rz: 48, h: 12, rot: 0 },
    { x: -165, z: 265, rx: 55, rz: 44, h: 13, rot: 0.3 },
    // hairpin rock pillar
    { x: -355, z: 360, rx: 62, rz: 55, h: 42, rot: 0, steep: true },
    // scenery islands outside the track
    { x: 760, z: -560, rx: 140, rz: 110, h: 46, rot: 0.4 },
    { x: -180, z: 760, rx: 170, rz: 110, h: 30, rot: -0.2 },
    { x: 640, z: 640, rx: 100, rz: 90, h: 26, rot: 0 },
    { x: -820, z: -680, rx: 120, rz: 110, h: 36, rot: 0.8 },
    { x: 200, z: -800, rx: 130, rz: 80, h: 24, rot: 0.1 },
    { x: 880, z: 120, rx: 70, rz: 120, h: 20, rot: 0 },
    // sandy cays with a few palms, well clear of the racing channel
    { x: 355, z: -435, rx: 46, rz: 40, h: 4.5, rot: 0.3 },
    { x: 468, z: 371, rx: 44, rz: 38, h: 4, rot: -0.5 },
    { x: 597, z: -145, rx: 40, rz: 36, h: 5, rot: 0.9 },
    { x: -65, z: -468, rx: 40, rz: 34, h: 4, rot: 0.2 },
  ],

  track: {
    halfWidth: 22,
    carveDepth: -5,
    points: [
      [-150, -380], [100, -390], [300, -350], [450, -240], [520, -60],
      [500, 130], [410, 280], [260, 350], [60, 370], [-50, 335],
      [-150, 385], [-250, 370], [-310, 440], [-400, 455], [-455, 370],
      [-600, 250], [-740, 80], [-755, -150], [-610, -330], [-360, -385],
    ],
  },

  // Narrow, risky canyon through the western peninsula.
  shortcut: {
    halfWidth: 11,
    depth: -3.2,
    points: [
      [-455, 345], [-450, 220], [-440, 60], [-450, -110], [-445, -250], [-400, -350], [-320, -392],
    ],
    // shallow coral reefs that scrape the hull (fraction along shortcut, side, radius)
    reefs: [
      { at: 0.22, side: 1, r: 5 },
      { at: 0.38, side: -1, r: 5 },
      { at: 0.55, side: 1, r: 5.5 },
      { at: 0.72, side: -1, r: 5 },
    ],
    rocks: [
      { at: 0.3, side: -0.5, r: 2.2 },
      { at: 0.47, side: 0.6, r: 2.4 },
      { at: 0.64, side: -0.4, r: 2.0 },
      { at: 0.82, side: 0.5, r: 2.3 },
    ],
    archAt: 0.5,
  },

  // Open-sea swell on the east side: big waves = natural jumps.
  swell: { dir: [1, 0], a: 380, b: 560, base: 0.55, extra: 1.55 },

  waves: [
    { dir: 25, length: 70, amp: 0.45 },
    { dir: -20, length: 41, amp: 0.3 },
    { dir: 70, length: 23, amp: 0.14 },
    { dir: -65, length: 12, amp: 0.06 },
  ],
  steepness: 0.55,

  // Placement by fraction of the main track length.
  ramps: [
    { at: 0.412, offset: -9, length: 14, width: 10, h0: -0.9, h1: 2.6 },
    { at: 0.412, offset: 9, length: 14, width: 10, h0: -0.9, h1: 2.6 },
    { at: 0.038, offset: 0, length: 16, width: 11, h0: -0.9, h1: 3.2 },
  ],
  itemRows: [0.12, 0.36, 0.53, 0.78],
  // glowing chevrons on the water: drive over for a burst of speed
  boostPads: [
    { path: 'shortcut', at: 0.18, offset: 0 },
    { path: 'shortcut', at: 0.52, offset: 0 },
    { path: 'shortcut', at: 0.82, offset: 0 },
    { path: 'track', at: 0.235, offset: 9 },
  ],
  checkpoints: [0.25, 0.5],

  colors: {
    deep: '#0a5a8c',
    shallow: '#27d3c3',
    sandWater: '#9ff0de',
    fog: '#bfe6f5',
  },
  sun: { elevation: 36, azimuth: 150 },
  lighting: {
    hdri: 'kloofendal_48d_partly_cloudy_puresky', // photographed sky; the sun follows it
    hdriIntensity: 1.15,
    exposure: 0.75,
    sunIntensity: 2.6,
    envIntensity: 0.8, // the photographed sky now does the fill light
    hemiIntensity: 0.25,
  },
};
