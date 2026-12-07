import * as THREE from 'three';

// Night sky dome: gradient, stars, a moon and a city-glow haze on the horizon.
export function createNightSky(lighting, moonDir) {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTop: { value: new THREE.Color(lighting.skyTop) },
      uHorizon: { value: new THREE.Color(lighting.skyHorizon) },
      uMoon: { value: moonDir.clone().normalize() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize((modelMatrix * vec4(position, 0.0)).xyz);
        vec4 p = projectionMatrix * viewMatrix * vec4((modelMatrix * vec4(position, 1.0)).xyz, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uTop, uHorizon, uMoon;
      varying vec3 vDir;
      float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
      void main() {
        vec3 d = normalize(vDir);
        float t = clamp(d.y, 0.0, 1.0);
        vec3 col = mix(uHorizon, uTop, pow(t, 0.45));
        // city glow just above the horizon
        col += vec3(0.5, 0.15, 0.6) * exp(-max(d.y, 0.0) * 18.0) * 0.35;
        // stars
        vec3 g = d * 220.0;
        vec3 cell = floor(g);
        float h = hash(cell);
        vec3 f = fract(g) - 0.5;
        float star = step(0.985, h) * smoothstep(0.18, 0.0, length(f)) * smoothstep(0.05, 0.3, d.y);
        col += vec3(0.85, 0.9, 1.0) * star * (0.6 + 1.4 * fract(h * 77.0));
        // moon + halo
        float md = dot(d, uMoon);
        col += vec3(0.85, 0.9, 1.0) * smoothstep(0.99955, 0.9997, md) * 2.5;
        col += vec3(0.35, 0.4, 0.7) * pow(max(md, 0.0), 300.0) * 0.6;
        if (d.y < 0.0) col = uHorizon * 0.6;
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(5000, 32, 16), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  return mesh;
}
