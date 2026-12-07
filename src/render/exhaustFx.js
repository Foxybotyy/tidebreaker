import * as THREE from 'three';

// Jet exhaust flames for the boats: per nozzle an inner core cone and an outer
// plume, both open cones shaded additively with HDR colour (so bloom picks them
// up), scrolling noise for turbulence and flicker, and Mach (shock) diamonds in
// the core when the boost is lit. A glowing nozzle disc sits at the outlet.
//
//   cruise : short, mostly blue-white core with a faint orange fringe
//   boost  : long afterburner plume, white-yellow core, orange-red tail, diamonds
//
// Nozzles come from the class: cls.exhausts = [[x, y, z, r], ...] in the boat's
// local frame (metres, bow -Z, stern +Z), the outlet centre and its radius.

const NOISE = /* glsl */ `
  float eh(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float en(vec3 x) {
    vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(eh(i), eh(i + vec3(1,0,0)), f.x), mix(eh(i + vec3(0,1,0)), eh(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(eh(i + vec3(0,0,1)), eh(i + vec3(1,0,1)), f.x), mix(eh(i + vec3(0,1,1)), eh(i + vec3(1,1,1)), f.x), f.y), f.z);
  }
`;

function flameMaterial(core) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 }, uThr: { value: 0 }, uBoost: { value: 0 }, uSeed: { value: Math.random() * 10 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying float vAx;
      void main() {
        vUv = uv;
        // view space, with the real normal matrix: the cones are scaled very
        // unevenly (thin and long), so mat3(modelMatrix) would bend the normals
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        // how much we look down the jet's axis (from behind the boat)
        vAx = abs(dot(normalize((modelViewMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz), vV));
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying float vAx;
      uniform float uTime, uThr, uBoost, uSeed;
      ${NOISE}
      void main() {
        float t = clamp(vUv.y, 0.0, 1.0); // 0 at the nozzle, 1 at the tip
        float ang = vUv.x * 6.2831;
        // fake volume: brightest where the cone faces the viewer, fading at the silhouette
        float facing = clamp(abs(dot(normalize(vN + 1e-5), normalize(vV + 1e-5))), 0.0, 1.0);
        float body = pow(max(facing, 1e-4), ${core ? '2.2' : '3.0'});
        // seen end-on the cone walls are all silhouette: light the jet by looking down its throat
        body = max(body, pow(vAx, 3.0) * ${core ? '0.75' : '0.4'} * (1.0 - t));
        // turbulence scrolling back along the plume
        vec3 q = vec3(cos(ang) * 1.3, sin(ang) * 1.3, t * ${core ? '5.0' : '3.2'} - uTime * ${core ? '22.0' : '14.0'}) + uSeed;
        float n = en(q * 1.7) * 0.6 + en(q * 4.1 + 7.0) * 0.4;
        float flick = 0.82 + 0.36 * en(vec3(uTime * 31.0, uSeed, 0.0));
        float len = pow(max(1.0 - t, 0.0) + 1e-5, 1.4) * smoothstep(0.0, 0.35, n + 0.45 - t * 0.6); // fades and tears apart toward the tip
        float root = smoothstep(0.0, 0.06, t);
        float I = body * len * root * flick * (0.35 + 0.95 * n) * 0.6;
        ${core ? `
        // Mach diamonds: bright bands in the core under boost
        // shock diamonds sit inside the jet: shaped by the body, fading downstream
        float dia = pow(clamp(0.5 + 0.5 * cos(t * 26.0 - 1.4), 0.0, 1.0), 7.0) * (1.0 - smoothstep(0.05, 0.62, t))
                  * pow(max(facing, 1e-4), 3.0) * (0.35 + 0.65 * uBoost) * 1.1;
        // cruise: a tight blue jet with a white-hot root and violet edges
        vec3 cruiseC = mix(vec3(1.7, 2.1, 3.4), mix(vec3(0.35, 0.55, 2.2), vec3(0.6, 0.25, 1.4), smoothstep(0.4, 0.9, t)), smoothstep(0.0, 0.35, t));
        // afterburner: white-yellow root, saturated yellow-orange body, red tips
        vec3 boostC = mix(vec3(2.6, 2.2, 1.7), mix(vec3(2.4, 1.15, 0.28), vec3(1.6, 0.35, 0.08), smoothstep(0.45, 0.9, t)), smoothstep(0.03, 0.4, t));
        vec3 diaC = mix(vec3(0.9, 1.3, 2.6), vec3(2.8, 2.3, 1.6), uBoost);
        vec3 col = mix(cruiseC * 0.85, boostC, uBoost) * I * (1.0 - 0.45 * t) + diaC * dia;
        float a = I + dia;
        ` : `
        // outer plume: torn, turbulent licks of orange fire around the core
        float tear = smoothstep(0.32, 0.62, n + 0.25 - t * 0.35);
        vec3 col = mix(vec3(1.9, 0.72, 0.15), vec3(0.6, 0.1, 0.03), smoothstep(0.0, 0.85, t + 0.3 * n));
        col = mix(col * vec3(0.5, 0.45, 1.6), col, 0.25 + 0.75 * uBoost);          // violet-blue at cruise
        col *= I * tear * (0.28 + 0.72 * uBoost);
        float a = I;
        `}
        float k = clamp(uThr * 0.85 + uBoost, 0.0, 1.6);
        col = clamp(col * k, 0.0, 5.0);
        if (col.r != col.r || col.g != col.g || col.b != col.b) col = vec3(0.0); // never let a NaN reach bloom
        gl_FragColor = vec4(col, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
  });
}

// open cone along +Z, base (nozzle) at z = 0, unit length and base radius 1
const coneGeo = (() => {
  const g = new THREE.CylinderGeometry(1, 0.18, 1, 24, 16, true);
  g.rotateX(-Math.PI / 2); // axis Y -> Z ; with rotateX(-90) the cylinder's +Y end goes to -Z
  g.translate(0, 0, 0.5);
  // uv.y must run 0 at the base (z = 0) -> 1 at the tip
  const p = g.attributes.position, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setY(i, p.getZ(i));
  return g;
})();
// slight bulge: plumes expand a little after the outlet, then taper
{
  const p = coneGeo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const z = p.getZ(i);
    const k = 1 + 0.35 * Math.sin(Math.min(1, z * 2.2) * Math.PI * 0.5) * (1 - z);
    p.setX(i, p.getX(i) * k); p.setY(i, p.getY(i) * k);
  }
  coneGeo.computeVertexNormals();
}

function glowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.35, 'rgba(255,220,170,0.7)');
  gr.addColorStop(1, 'rgba(255,120,40,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
let _glowTex = null;

export class BoatExhaust {
  // root: the boat's mesh root (flames are parented to it), cls: boat class
  constructor(root, cls) {
    this.root = root;
    this.items = [];
    this.thr = 0; this.boost = 0;
    const list = cls.exhausts || [];
    if (!list.length) return;
    _glowTex = _glowTex || glowTexture();
    const body = root.userData.body || root;
    for (const [x, y, z, r] of list) {
      const g = new THREE.Group();
      g.position.set(x, y, z);
      const coreM = flameMaterial(true), plumeM = flameMaterial(false);
      const core = new THREE.Mesh(coneGeo, coreM);
      const plume = new THREE.Mesh(coneGeo, plumeM);
      core.renderOrder = plume.renderOrder = 5;
      core.frustumCulled = plume.frustumCulled = false;
      const glowM = new THREE.SpriteMaterial({ map: _glowTex, color: new THREE.Color(2.2, 1.3, 0.9), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
      const glow = new THREE.Sprite(glowM);
      glow.position.z = 0.05;
      g.add(core, plume, glow);
      body.add(g);
      this.items.push({ g, core, plume, glow, r });
    }
  }

  // throttle 0..1, boosting bool
  update(dt, time, throttle, boosting, visible = true) {
    if (!this.items.length) return;
    const k = Math.min(1, dt * 8);
    this.thr += (Math.max(0, throttle) - this.thr) * k;
    this.boost += ((boosting ? 1 : 0) - this.boost) * Math.min(1, dt * (boosting ? 10 : 3));
    const on = visible && (this.thr > 0.02 || this.boost > 0.02);
    for (const it of this.items) {
      it.g.visible = on;
      if (!on) continue;
      const r = it.r, b = this.boost, th = this.thr;
      const flick = 0.92 + 0.16 * Math.random();
      const coreLen = r * (2.2 + 3.6 * th + 9.0 * b) * flick;
      const plumeLen = r * (1.8 + 3.8 * th + 15.0 * b) * flick;
      it.core.scale.set(r * 0.42, r * 0.42, coreLen);
      it.plume.scale.set(r * (0.68 + 0.2 * b), r * (0.68 + 0.2 * b), plumeLen);
      for (const m of [it.core.material, it.plume.material]) {
        m.uniforms.uTime.value = time; m.uniforms.uThr.value = th; m.uniforms.uBoost.value = b;
      }
      it.glow.scale.setScalar(r * (1.3 + 0.8 * th + 2.2 * b));
      it.glow.material.opacity = 0.1 + 0.18 * th + 0.4 * b;
      it.glow.material.color.setRGB(1.6 + 0.8 * b, 1.3 + 0.1 * b, 1.6 - 0.8 * b); // blue-white at cruise, orange under boost
    }
  }
}
