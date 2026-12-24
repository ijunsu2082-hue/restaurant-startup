import * as THREE from 'three';
import { DOOR, ROOM } from '../sim/layout';
import { FAR, INTRO, patchBuild, type MotionUniforms } from './motion';

type Shader = Parameters<THREE.Material['onBeforeCompile']>[0];

/** Fades from the ceiling down. Only the temporary walls carry this code. */
function patchDissolve(s: Shader, u: MotionUniforms) {
  s.uniforms.uDissolve = u.uDissolve;
  s.vertexShader = s.vertexShader
    .replace('#include <common>', '#include <common>\nvarying float vHigh;')
    .replace('#include <project_vertex>', '#include <project_vertex>\nvHigh = (modelMatrix * vec4(transformed, 1.0)).y;');
  s.fragmentShader = s.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying float vHigh;\nuniform float uDissolve;')
    .replace('#include <opaque_fragment>', `#include <opaque_fragment>
      gl_FragColor.a *= 1.0 - smoothstep(0.0, 1.0, uDissolve * 1.6 - (1.0 - clamp(vHigh / 3.4, 0.0, 1.0)) * 0.6);`);
}

interface Extra { floor?: boolean; dissolve?: boolean; plain?: boolean }

/** Adds the baked lamp light, the opening movement and, for temporary walls, the dissolve. */
function dress<M extends THREE.Material>(m: M, room: THREE.Texture, u: MotionUniforms, opt: Extra & { glow?: number }): M {
  const glow = opt.glow ?? 1;
  // Always in the see-through pass, so that starting the fade needs no new shader.
  if (opt.dissolve) m.transparent = true;
  // One pass for see-through, two-sided things: two would look up their program again on every frame.
  m.forceSinglePass = true;
  m.onBeforeCompile = (s) => {
    patchBuild(s, u);
    if (opt.dissolve) patchDissolve(s, u);
    if (opt.plain) return;
    s.uniforms.uRoom = { value: room };
    s.uniforms.uGlow = { value: new THREE.Color('#ffb060').multiplyScalar(6.4 * glow) };
    s.uniforms.uLampRows = u.uLampRows;
    s.uniforms.uContact = u.uContact;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRoom;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 roomP = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          roomP = instanceMatrix * roomP;
        #endif
        vRoom = (modelMatrix * roomP).xyz;`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRoom;\nuniform sampler2D uRoom;\nuniform vec3 uGlow;\nuniform vec3 uLampRows;\nuniform float uContact;')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        vec4 baked = texture2D(uRoom, vRoom.xz / vec2(${ROOM.width.toFixed(1)}, ${ROOM.depth.toFixed(1)}) + 0.5);
        float insideRoom = step(abs(vRoom.x), 9.05) * step(vRoom.z, 6.1);
        vec3 upN = inverseTransformDirection(normal, viewMatrix);
        float lampH = 1.0 - smoothstep(1.85, 2.15, vRoom.y);
        float lampOn = mix(mix(uLampRows.x, uLampRows.y, smoothstep(-1.6, -0.5, vRoom.z)), uLampRows.z, smoothstep(1.4, 2.4, vRoom.z));
        reflectedLight.directDiffuse += uGlow * baked.r * lampOn * insideRoom * lampH * (0.32 + 0.68 * max(upN.y, 0.0))
          * mix(0.75, 1.15, clamp(vRoom.y, 0.0, 1.0)) * diffuseColor.rgb * RECIPROCAL_PI;
        // Light that comes back up off the pale floor.
        reflectedLight.indirectDiffuse += vec3(1.0, 0.86, 0.7) * 1.7 * insideRoom * max(0.24 - upN.y * 0.76, 0.0) * diffuseColor.rgb * RECIPROCAL_PI;
        ${opt.floor ? `float contact = mix(1.0, baked.g, insideRoom * smoothstep(0.0, 0.4, uContact - length(vRoom.xz - vec2(${DOOR.x.toFixed(2)}, ${DOOR.z.toFixed(2)})) * ${(INTRO.wave / FAR).toFixed(4)})); reflectedLight.indirectDiffuse *= contact; reflectedLight.directDiffuse *= mix(1.0, contact, 0.75); reflectedLight.indirectSpecular *= contact;` : ''}`);
  };
  m.customProgramCacheKey = () => `room-${opt.floor ? 1 : 0}${opt.dissolve ? 1 : 0}${opt.plain ? 1 : 0}`;
  return m;
}

export type Mats = ReturnType<typeof makeMaterials>;

export function makeMaterials(room: THREE.Texture, wood: THREE.Texture, tile: THREE.Texture, floor: THREE.Texture, u: MotionUniforms, dissolve = false) {
  const std = (p: THREE.MeshStandardMaterialParameters, opt: Extra & { glow?: number } = {}) =>
    dress(new THREE.MeshStandardMaterial(p), room, u, { ...opt, dissolve });
  return {
    matte: std({ vertexColors: true, roughness: 0.86 }),
    satin: std({ vertexColors: true, roughness: 0.42 }),
    wood: std({ vertexColors: true, roughness: 0.55, map: wood }),
    metal: std({ vertexColors: true, roughness: 0.3, metalness: 0.9, side: THREE.DoubleSide }),
    tile: std({ vertexColors: true, roughness: 0.22, map: tile }),
    leaf: std({ vertexColors: true, roughness: 0.7, side: THREE.DoubleSide }),
    glass: std({ color: '#eaf2ff', roughness: 0.05, metalness: 0, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide }, { glow: 0.5 }),
    pane: dress(new THREE.MeshStandardMaterial({ color: '#cfe0ff', roughness: 0.04, transparent: true, opacity: 0.14, depthWrite: false }), room, u, { plain: true, dissolve }),
    people: std({ vertexColors: true, roughness: 0.78 }),
    floor: std({ map: floor, roughness: 0.38 }, { floor: true }),
    lit: dress(new THREE.MeshBasicMaterial({ vertexColors: true }), room, u, { plain: true, dissolve }),
  };
}

/** Shadow material that follows the opening movement. */
export function buildDepthMaterial(u: MotionUniforms) {
  const m = new THREE.MeshDepthMaterial();
  m.onBeforeCompile = (s) => patchBuild(s, u);
  m.customProgramCacheKey = () => 'room-depth';
  return m;
}

export const disposeMaterials = (m: Mats) => Object.values(m).forEach((x) => x.dispose());
