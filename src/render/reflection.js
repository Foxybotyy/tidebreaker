import * as THREE from 'three';

// Planar mirror reflection for flat water (cliffs, boats, sky mirrored in the
// river). Each frame the scene is rendered from the camera flipped about the
// water plane into a half-res HDR target, with an oblique near plane so
// nothing under the surface leaks in. The water shader projects its own
// surface position with `matrix` and wobbles the lookup by its normals.

const _plane = new THREE.Plane(), _normal = new THREE.Vector3(0, 1, 0);
const _cam = new THREE.Vector3(), _view = new THREE.Vector3(), _target = new THREE.Vector3();
const _look = new THREE.Vector3(), _rot = new THREE.Matrix4(), _clip = new THREE.Vector4(), _q = new THREE.Vector4();
const _planePt = new THREE.Vector3();

export function createReflection(renderer, scale = 0.5) {
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const rt = new THREE.WebGLRenderTarget(Math.max(2, size.x * scale | 0), Math.max(2, size.y * scale | 0), {
    type: THREE.HalfFloatType, samples: 4,
  });
  const vcam = new THREE.PerspectiveCamera();
  const matrix = new THREE.Matrix4();
  const uniforms = { uRefl: { value: rt.texture }, uReflMat: { value: matrix }, uReflOn: { value: 0 } };

  return {
    uniforms,
    resize() {
      renderer.getDrawingBufferSize(size);
      rt.setSize(Math.max(2, size.x * scale | 0), Math.max(2, size.y * scale | 0));
    },
    // hide: objects to leave out (the water itself, spray particles)
    render(scene, camera, level, hide = []) {
      _planePt.set(0, level, 0);
      camera.updateMatrixWorld();
      _cam.setFromMatrixPosition(camera.matrixWorld);
      if (_cam.y < level + 0.05) { uniforms.uReflOn.value = 0; return; }
      _view.subVectors(_planePt, _cam);
      _view.reflect(_normal).negate().add(_planePt);
      _rot.extractRotation(camera.matrixWorld);
      _look.set(0, 0, -1).applyMatrix4(_rot).add(_cam);
      _target.subVectors(_planePt, _look).reflect(_normal).negate().add(_planePt);
      vcam.position.copy(_view);
      vcam.up.set(0, 1, 0).applyMatrix4(_rot).reflect(_normal);
      vcam.lookAt(_target);
      vcam.near = camera.near; vcam.far = camera.far;
      vcam.updateMatrixWorld();
      vcam.projectionMatrix.copy(camera.projectionMatrix);
      matrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
      matrix.multiply(vcam.projectionMatrix).multiply(vcam.matrixWorldInverse);
      // oblique clip: near plane = water plane (Lengyel)
      _plane.setFromNormalAndCoplanarPoint(_normal, _planePt).applyMatrix4(vcam.matrixWorldInverse);
      _clip.set(_plane.normal.x, _plane.normal.y, _plane.normal.z, _plane.constant);
      const e = vcam.projectionMatrix.elements;
      _q.x = (Math.sign(_clip.x) + e[8]) / e[0];
      _q.y = (Math.sign(_clip.y) + e[9]) / e[5];
      _q.z = -1;
      _q.w = (1 + e[10]) / e[14];
      _clip.multiplyScalar(2 / _clip.dot(_q));
      e[2] = _clip.x; e[6] = _clip.y; e[10] = _clip.z + 1 - 0.003; e[14] = _clip.w;
      vcam.projectionMatrixInverse.copy(vcam.projectionMatrix).invert();

      const vis = hide.map((o) => o.visible);
      hide.forEach((o) => { o.visible = false; });
      const prevRT = renderer.getRenderTarget();
      const prevShadow = renderer.shadowMap.autoUpdate;
      renderer.shadowMap.autoUpdate = false; // reuse this frame's shadow maps
      renderer.setRenderTarget(rt);
      renderer.clear();
      renderer.render(scene, vcam);
      renderer.setRenderTarget(prevRT);
      renderer.shadowMap.autoUpdate = prevShadow;
      hide.forEach((o, i) => { o.visible = vis[i]; });
      uniforms.uReflOn.value = 1;
    },
  };
}
