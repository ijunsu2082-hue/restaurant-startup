import * as THREE from 'three';

/** Barrel strength. The overlay uses the same numbers, so boxes stay on the people. */
const LENS = 0.075;

/** Where a point of the undistorted picture (-1..1) lands on screen after the lens. */
export function barrel(x: number, y: number, aspect: number, out: { x: number; y: number }, amount = 1) {
  const K = LENS * amount;
  const R = 1 + K * (aspect * aspect + 1);
  let ox = x, oy = y;
  for (let i = 0; i < 6; i++) {
    const f = R / (1 + K * (ox * ox * aspect * aspect + oy * oy));
    ox = x * f;
    oy = y * f;
  }
  out.x = ox;
  out.y = oy;
}

/** And back again, for clicks. */
export function unbarrel(x: number, y: number, aspect: number, out: { x: number; y: number }, amount = 1) {
  const K = LENS * amount;
  const f = (1 + K * (x * x * aspect * aspect + y * y)) / (1 + K * (aspect * aspect + 1));
  out.x = x * f;
  out.y = y * f;
}

/** Security-camera look in one full-screen pass: lens, cool grey colour, grain, soft corners. */
export class CctvPass {
  private target: THREE.WebGLRenderTarget;
  private scene = new THREE.Scene();
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private mat: THREE.ShaderMaterial;
  private quad: THREE.Mesh;
  private size = new THREE.Vector2();

  constructor(samples: number) {
    this.target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, colorSpace: THREE.SRGBColorSpace, samples });
    // three builds every shader a second time for an ordinary render target, because tone mapping and colour
    // conversion are left out there. With this flag it renders exactly as to the canvas and uses the same shaders.
    (this.target as THREE.WebGLRenderTarget & { isXRRenderTarget: boolean }).isXRRenderTarget = true;
    this.mat = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, transparent: true, blending: THREE.NoBlending, toneMapped: false,
      uniforms: { tMap: { value: this.target.texture }, uTime: { value: 0 }, uAspect: { value: 1 }, uRes: { value: new THREE.Vector2(1, 1) }, uAmount: { value: 1 }, uTune: { value: 0 } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `
        varying vec2 vUv; uniform sampler2D tMap; uniform float uTime; uniform float uAspect; uniform vec2 uRes;
        float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
        uniform float uAmount; uniform float uTune;
        void main() {
          vec2 d = vUv * 2.0 - 1.0;
          float r2 = d.x * d.x * uAspect * uAspect + d.y * d.y;
          float lens = ${LENS} * uAmount;
          float f = (1.0 + lens * r2) / (1.0 + lens * (uAspect * uAspect + 1.0));
          vec2 uv = d * f * 0.5 + 0.5;
          float line = floor(vUv.y * 90.0);
          float jolt = uTune * uTune;
          if (uTune > 0.0) {
            // A camera being tuned in: rows slip sideways and the picture rolls once.
            uv.x += (hash(vec2(line, floor(uTime * 60.0))) - 0.5) * 0.09 * jolt * step(0.45, hash(vec2(floor(vUv.y * 11.0), floor(uTime * 40.0))));
            uv.y = fract(uv.y + 0.16 * jolt);
          }
          vec4 src = texture2D(tMap, uv);
          vec3 c = src.rgb;
          vec2 px = 1.0 / uRes;
          vec3 soft = (texture2D(tMap, uv + vec2(px.x, 0.0)).rgb + texture2D(tMap, uv - vec2(px.x, 0.0)).rgb + texture2D(tMap, uv + vec2(0.0, px.y)).rgb + texture2D(tMap, uv - vec2(0.0, px.y)).rgb) * 0.25;
          c = max(vec3(0.0), c + (c - soft) * 0.55 * uAmount);
          // The picture arrives tone mapped and in display colours.
          vec3 o = c;
          float l = dot(o, vec3(0.299, 0.587, 0.114));
          o = mix(o, mix(vec3(l), o, 0.5) * vec3(0.95, 1.0, 1.06) * 0.93 + 0.035 * src.a, uAmount);
          float n = hash(floor(gl_FragCoord.xy) + fract(uTime * 7.13) * 811.0) - 0.5;
          o += n * (0.075 - 0.035 * l) * uAmount;
          o *= 1.0 - 0.02 * uAmount * step(0.5, fract(gl_FragCoord.y * 0.25));
          o *= 1.0 - 0.36 * uAmount * smoothstep(0.55, 1.5, sqrt(r2) / sqrt(uAspect));
          float snow = hash(floor(gl_FragCoord.xy / 2.0) + fract(uTime * 3.7) * 377.0);
          o = mix(o, vec3(snow * 0.75), jolt * 0.72);
          gl_FragColor = vec4(clamp(o, 0.0, 1.0) * mix(src.a, 1.0, step(0.999, src.a)), src.a);
        }`,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  /** Asks for this pass's own shader. */
  compile(gl: THREE.WebGLRenderer) {
    gl.compile(this.scene, this.cam);
  }

  render(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, time: number, amount = 1, tune = 0) {
    // At most 1.5 pixels per point: a security picture is soft anyway.
    gl.getDrawingBufferSize(this.size).multiplyScalar(Math.min(1, 1.5 / gl.getPixelRatio())).round();
    if (this.target.width !== this.size.x || this.target.height !== this.size.y) this.target.setSize(this.size.x, this.size.y);
    this.mat.uniforms.uTime!.value = tune > 0 ? time : Math.floor(time * 18) / 18;
    this.mat.uniforms.uAmount!.value = amount;
    this.mat.uniforms.uTune!.value = tune;
    this.mat.uniforms.uAspect!.value = camera.aspect;
    this.mat.uniforms.uRes!.value.copy(this.size);
    gl.setRenderTarget(this.target);
    gl.render(scene, camera);
    gl.setRenderTarget(null);
    gl.render(this.scene, this.cam);
  }

  dispose() {
    this.target.dispose();
    this.mat.dispose();
    this.quad.geometry.dispose();
  }
}
