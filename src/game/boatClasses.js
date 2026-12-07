// Boat classes (all user-supplied Tripo models, optimised into public/models).
// They share the same hull sample points (so collisions and buoyancy stay
// fair) and differ in mass, power, drag and grip.
// Top speed ~ sqrt(maxThrust / dragQuad), launch ~ maxThrust / mass.
//
//   Inferno  (red speed boat)      balanced all-rounder
//   Phantom  (stealth racer)       heavy, slow off the line, highest top speed
//   Nomad    (explorer speedboat)  light, quick off the line, carves hardest
//   Vortex   (twin-jet racer)      fast and steady
//   Razor    (foiling interceptor) explosive launch, light on its foils
//
// exhausts: [[x, y, z, r], ...] jet outlets in the normalised model frame
// (metres, bow -Z, stern +Z), measured from renders of each model.

export const BOAT_CLASSES = {
  inferno: {
    id: 'inferno',
    name: 'Inferno',
    kind: 'Offshore speedboat',
    model: './models/boat-red.glb',
    length: 6.6,
    halfBeam: 1.3,
    tint: 'red',
    outboard: false,
    driver: false,
    stats: { speed: 3, accel: 4, handling: 4 },
    aiLatAccel: 10.5,
    spec: { maxThrust: 8900, maxSteer: 0.54 },
    exhausts: [[0, 0.42, 3.22, 0.22]],
  },
  phantom: {
    id: 'phantom',
    name: 'Phantom',
    kind: 'Stealth racer',
    model: './models/boat-stealth.glb',
    length: 7.2,
    halfBeam: 1.35,
    tint: 'red',
    outboard: false,
    driver: false,
    stats: { speed: 5, accel: 3, handling: 2 },
    aiLatAccel: 9.5,
    spec: {
      mass: 1150,
      inertia: [4300, 4900, 1400],
      maxThrust: 10900,
      dragQuad: 5.2,
      maxSteer: 0.46,
      latQuadFront: 165,
      latQuadRear: 235,
      bank: 75,
    },
    exhausts: [[-1.0, 0.07, 3.5, 0.15], [1.0, 0.07, 3.5, 0.15]],
  },
  nomad: {
    id: 'nomad',
    name: 'Nomad',
    kind: 'Explorer speedboat',
    model: './models/boat-explorer.glb',
    modelFlip: true, // model's bow faces +Z
    length: 6.4,
    halfBeam: 1.35,
    tint: 'red', // the red bow takes the team colour, the blue stern stays
    outboard: false,
    driver: false,
    stats: { speed: 2, accel: 5, handling: 5 },
    aiLatAccel: 11,
    spec: {
      mass: 760,
      inertia: [2900, 3300, 980],
      maxThrust: 7900,
      dragQuad: 5.7,
      maxSteer: 0.62,
      latQuadFront: 225,
      latQuadRear: 310,
      bank: 95,
    },
    exhausts: [[-0.26, 0.14, 3.1, 0.1], [0.26, 0.14, 3.1, 0.1]],
  },
  // user-supplied models (futuristic racing / speed boat), red-black-white
  // livery: the team colour replaces the red paint (tint: 'red')
  vortex: {
    id: 'vortex',
    name: 'Vortex',
    kind: 'Twin-jet racer',
    model: './models/boat-racing.glb',
    modelFlip: true, // model's bow faces +Z
    length: 6.4,
    halfBeam: 1.6,
    tint: 'red',
    outboard: false,
    driver: false,
    stats: { speed: 4, accel: 4, handling: 3 },
    aiLatAccel: 10.5,
    exhausts: [[-0.6, 0.55, 3.0, 0.24], [0.6, 0.55, 3.0, 0.24]],
    spec: {
      mass: 900,
      inertia: [3400, 3900, 1150],
      maxThrust: 9800,
      dragQuad: 5.4,
      maxSteer: 0.52,
      latQuadFront: 205,
      latQuadRear: 285,
      bank: 85,
    },
  },
  razor: {
    id: 'razor',
    name: 'Razor',
    kind: 'Foiling interceptor',
    model: './models/boat-speed.glb',
    modelFlip: true,
    keel: -1.05, // foils reach down into the water, hull rides above
    length: 7.0,
    halfBeam: 1.3,
    tint: 'red',
    outboard: false,
    driver: false,
    stats: { speed: 4, accel: 5, handling: 3 },
    aiLatAccel: 10,
    exhausts: [[-0.4, 0.0, 3.35, 0.25], [0.4, 0.0, 3.35, 0.25]],
    spec: {
      mass: 820,
      inertia: [3100, 3600, 1050],
      maxThrust: 9300,
      dragQuad: 5.5,
      maxSteer: 0.5,
      latQuadFront: 200,
      latQuadRear: 280,
      bank: 85,
    },
  },
};

export const CLASS_ORDER = ['inferno', 'phantom', 'nomad', 'vortex', 'razor'];
