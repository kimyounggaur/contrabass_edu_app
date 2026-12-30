// 콘트라베이스 본체와 줄의 재질, 그리고 짚은 자리에 따라 휘는 줄 네 개.
// 정점마다 재질 번호(aKind)와 트인 정도(aOpen)를 받고, 나뭇결은 악기 좌표(mm)로 셰이더에서 그린다. 줄에는 소리 나는 정도(aGold)가 더 있다.
import * as THREE from 'three';
import { SOFT_SHADOW, replaceOrThrow, setShadowQuality, withSoftShadow } from './skin.js';

// 가리는 것을 몇 점으로 찾다가 놓친 화소가 흰 점으로 남지 않게, 놓쳐도 좁게 한 번 더 잰다
const STEADY = replaceOrThrow(SOFT_SHADOW, 'clamp((c.z - block / hits) * uShadow.x, uShadow.y, uShadow.z)', '(hits < .5 ? uShadow.y : clamp((c.z - block / hits) * uShadow.x, uShadow.y, uShadow.z))').replace('if (hits < .5) return 1.;', '\n#if SHADOW_TAPS < 20\n  if (hits < .5) return 1.;\n#endif\n');

/** 재질마다: 색(선형)과 거칠기 / 금속, 투명 칠, 주변 빛, 스스로 내는 빛 */
export const LOOK = {
  ebony: [[0.020, 0.017, 0.016, 0.42], [0, 0.20, 0.9, 0]],
  maple: [[0.33, 0.125, 0.040, 0.50], [0, 0.35, 1, 0]],
  spruce: [[0.40, 0.155, 0.040, 0.50], [0, 0.40, 1, 0]],
  rib: [[0.24, 0.080, 0.024, 0.62], [0, 0.10, 0.9, 0]],
  steel: [[0.62, 0.62, 0.64, 0.30], [1, 0, 1, 0]],
  brass: [[0.80, 0.56, 0.24, 0.28], [1, 0, 1, 0]],
  bridge: [[0.60, 0.41, 0.22, 0.62], [0, 0, 1, 0]],
  dark: [[0.010, 0.008, 0.007, 0.8], [0, 0, 0.6, 0]],
  gold: [[1.0, 0.60, 0.10, 0.30], [0.55, 0, 1, 0.55]],
  pernambuco: [[0.27, 0.070, 0.020, 0.40], [0, 0.45, 1, 0]],
  silver: [[0.74, 0.74, 0.76, 0.26], [1, 0, 1, 0]],
  leather: [[0.040, 0.026, 0.019, 0.66], [0, 0, 1, 0]],
  pearl: [[0.62, 0.68, 0.70, 0.22], [0.15, 0.6, 1, 0]],
  hair: [[0.70, 0.63, 0.50, 0.62], [0, 0, 1, 0]],
  tip: [[0.74, 0.70, 0.60, 0.36], [0, 0.2, 1, 0]],
};
/** 활에만 쓰는 재질. 악기의 재질 뒤에 이 차례로 붙는다(번호 9~14) */
export const BOW_MATS = ['pernambuco', 'silver', 'leather', 'pearl', 'hair', 'tip'];
const GRAIN = /* glsl */`
float h2(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return mix(mix(h2(i), h2(i+vec2(1,0)), f.x), mix(h2(i+vec2(0,1)), h2(i+vec2(1,1)), f.x), f.y); }
vec3 grain(vec3 c, float kind, vec3 P){
  if (kind < .5) return c * (.75 + .55*n2(vec2(P.x*1.667, P.y*.03)));                                                          // 흑단
  if (kind < 1.5) { float f = sin(P.y*.365 + 5.*n2(vec2(P.x*.037, P.y*.027)) + 2.*n2(vec2(P.x*.2, P.y*.054))); return c * (.84 + .20*smoothstep(-1., 1., f) + .18*n2(vec2(P.x + P.z, P.y*.023))); } // 단풍나무 물결무늬
  if (kind < 2.5) { float x = P.x*.5545 + .8*n2(vec2(P.x*.0227, P.y*.0043)); float fade = 1. - smoothstep(.12, .42, fwidth(P.x*.5545)); float l = smoothstep(.55, 1., abs(fract(x)*2.-1.)) * fade + .22*(1.-fade); return c * (1.06 - .20*l) * (.90 + .20*n2(vec2(P.x*.0318, P.y*.0029))); } // 가문비 곧은 결
  if (kind < 3.5) { float t = P.x*.8 - P.y; float f = sin(t*.33 + 5.*n2(vec2(t*.021, P.z*.024)) + 2.*n2(vec2(t*.11, P.z*.09))); return c * (.90 + .13*smoothstep(-1., 1., f) + .07*n2(vec2(t*.6, P.z*.012))); } // 옆판의 물결무늬
  if (kind < 4.5) return c * (.82 + .18*sin(P.y*3.)*(1. - smoothstep(.6, 2.2, fwidth(P.y*3.))));                               // 감긴 줄
  if (kind > 8.5 && kind < 9.5) return c * (.80 + .22*n2(vec2(P.x*.045, P.y*.9 + P.z*.7)) + .20*n2(vec2(P.x*.012, P.z*2.3 - P.y*1.7)));  // 활대: 길이를 따라 흐르는 고운 결
  if (kind > 10.5 && kind < 11.5) return c * (.86 + .28*n2(P.xz*1.7 + P.y));                                                      // 가죽
  if (kind > 12.5 && kind < 13.5) { float w = 1. - smoothstep(.35, 1.1, fwidth(P.z*5.)); return c * mix(1., .74 + .46*n2(vec2(P.z*5., P.x*.02 + 3.)), w); } // 활털 가닥
  return c; }
`;

export function createWood(turn, softness, mats) {
  const m = new THREE.MeshPhysicalMaterial({ name: 'Bass', clearcoat: 1, clearcoatRoughness: 0.22, side: THREE.DoubleSide });
  m.envMapRotation = turn;
  setWoodQuality(m, 'full');
  Object.assign(m.defines, { MATS: mats.length, GOLD: mats.indexOf('gold') });
  const vec4s = at => mats.map(name => new THREE.Vector4(...LOOK[name][at]));
  m.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, { uShadow: { value: softness }, uTone: { value: vec4s(0) }, uKind: { value: vec4s(1) } });
    shader.vertexShader = replaceOrThrow(shader.vertexShader, 'void main() {', `attribute float aOpen; attribute float aKind; attribute float aGold;
uniform vec4 uTone[ MATS ]; uniform vec4 uKind[ MATS ];
varying float vOpen; varying vec4 vTone; varying vec4 vKind; varying float vMat; varying vec3 vAt;
void main() { int k = int( aKind + .5 ); vOpen = aOpen; vTone = mix( uTone[ k ], uTone[ GOLD ], aGold ); vKind = mix( uKind[ k ], uKind[ GOLD ], aGold ); vMat = aGold > .5 ? 8. : aKind; vAt = position * 1000.;`);
    const edits = [
      ['void main() {', `varying float vOpen; varying vec4 vTone; varying vec4 vKind; varying float vMat; varying vec3 vAt; float gSh = 1.;\n${GRAIN}\nvoid main() {`],
      ['#include <shadowmap_pars_fragment>', `#include <shadowmap_pars_fragment>\n${STEADY}`],
      ['#include <color_fragment>', 'diffuseColor.rgb = grain( vTone.rgb, floor( vMat + .5 ), vAt );'],
      ['#include <roughnessmap_fragment>', 'float roughnessFactor = vTone.a;'],
      ['#include <metalnessmap_fragment>', 'float metalnessFactor = vKind.x;'],
      ['#include <emissivemap_fragment>', 'totalEmissiveRadiance += vTone.rgb * vKind.w;'],
      ['#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n  material.clearcoat = vKind.y;'],
      ['#include <lights_fragment_begin>', withSoftShadow(THREE.ShaderChunk.lights_fragment_begin, ' directLight.color *= gSh;')],
      ['#include <aomap_fragment>', /* glsl */`
  { float open = clamp( vOpen, 0., 1. );
    reflectedLight.indirectDiffuse *= vKind.z * mix( vec3( .16, .09, .07 ), vec3( 1. ), pow( open, 1.1 ) ); // 손 가까이에서는 살빛이 돈다
    reflectedLight.indirectSpecular *= vKind.z * mix( .10, 1., open );
    reflectedLight.directDiffuse *= mix( .35, 1., smoothstep( .02, .35, open ) );
    if ( abs( vMat - 2. ) < .5 ) { clearcoatSpecularDirect *= .28; reflectedLight.directSpecular *= .5; } // 앞판의 칠에 비친 조명은 손가락 사이에서 흰 얼룩처럼 보인다
    clearcoatSpecularIndirect *= vKind.z * mix( .06, 1., smoothstep( .15, .8, open ) ); }`],
    ];
    for (const [find, replacement] of edits) shader.fragmentShader = replaceOrThrow(shader.fragmentShader, find, replacement);
  };
  m.customProgramCacheKey = () => 'contrabass';
  return m;
}
/** 매끈한 겉면에서는 부드러운 그림자의 알갱이가 눈에 띄어, 여유가 있는 기기에서는 더 촘촘하게 잰다 */
export function setWoodQuality(material, quality) {
  setShadowQuality(material, quality);
  if (quality === 'full') Object.assign(material.defines, { SHADOW_SEARCH: 12, SHADOW_TAPS: 32 });
}

/** 줄 네 개. rest: [{ a, b, r }] 너트와 브리지의 점(mm)과 반지름, pluckAt: 뜯는 자리(너트에서 mm). 짚은 자리를 지나는 꺾은선에, 당기거나 울리는 만큼 옆으로 더한다 */
export function buildStrings(rest, steel, material, pluckAt) {
  const SIDES = 8;
  const long = -rest[0].b[1];
  const at = []; // 너트에서 잰 거리(mm). 손이 오는 곳은 촘촘하게
  for (let s = 0; s < 850; s += 5) at.push(s);
  for (let s = 850; s < long; s += 18) at.push(s);
  at.push(long, pluckAt);
  at.sort((a, b) => a - b);
  const rings = at.length;
  const count = rest.length * rings * SIDES;
  const P = new Float32Array(count * 3); const N = new Float32Array(count * 3); const G = new Float32Array(count);
  const index = [];
  rest.forEach((_, k) => { for (let j = 0; j < rings; j += 1) for (let i = 0; i < SIDES; i += 1) { const v = (k * rings + j) * SIDES + i; const t = (i / SIDES) * Math.PI * 2; N[v * 3] = Math.cos(t); N[v * 3 + 2] = Math.sin(t); if (j < rings - 1) { const w = (k * rings + j) * SIDES + (i + 1) % SIDES; index.push(v, w, v + SIDES, w, w + SIDES, v + SIDES); } } });
  const g = new THREE.BufferGeometry();
  const live = (a, n) => { const x = new THREE.BufferAttribute(a, n); x.setUsage(THREE.DynamicDrawUsage); return x; };
  g.setIndex(index);
  g.setAttribute('position', live(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3)); g.setAttribute('aGold', live(G, 1));
  g.setAttribute('aKind', new THREE.BufferAttribute(new Float32Array(count).fill(steel), 1)); g.setAttribute('aOpen', new THREE.BufferAttribute(new Float32Array(count).fill(0.92), 1));
  const mesh = new THREE.Mesh(g, material);
  mesh.frustumCulled = false; mesh.castShadow = mesh.receiveShadow = true;
  /** 꺾은선 위에서 너트로부터 s 만큼 간 점의 x, z */
  const line = points => { const out = new Float32Array(rings * 2); let i = 0; at.forEach((s, j) => { while (i < points.length - 2 && -points[i + 1][1] < s) i += 1; const [p, q] = [points[i], points[i + 1]]; const t = (s + p[1]) / (p[1] - q[1]); out[j * 2] = p[0] + (q[0] - p[0]) * t; out[j * 2 + 1] = p[2] + (q[2] - p[2]) * t; }); return out; };
  const free = rest.map(r => line([r.a, r.b]));
  let held = null; // 지금 눌린 모양
  /** 운지 하나의 줄 모양: 어느 줄, 짚은 점들. last 는 소리 나는 부분이 시작하는 곳. 하모닉스는 줄이 눌리지 않고, 살짝 댄 곳(node)의 양쪽이 모두 울린다 */
  const shape = ({ string, stops, node = 0, drop = 0 }) => { const r = rest[string]; const last = stops.length ? -stops.at(-1)[1] : 0; return { string, last, node, drop, line: line([r.a, ...stops, r.b]), gold: at.map(s => (s >= last - 1 ? 1 : 0)) }; };
  /**
   * 앞 운지를 wa 만큼, 다음 운지를 wb 만큼 짚은 모습. base: 두 운지가 함께 짚고 있는 모양(같은 자리에서 손가락만 바뀔 때)
   * swing: { string, last, node, x, z, round } 그 줄을 옆으로 (x, z)mm 만큼 옮긴다. 당길 때는 뜯는 자리가 꼭짓점이고, 울릴 때(round)는 활처럼 휜다. 하모닉스는 댄 곳(node)이 가만히 있고 양쪽이 반대로 휜다
   */
  function press(a, b, wa, wb, base = null, swing = null) {
    held = { a, b, wa, wb, base };
    rest.forEach((r, k) => {
      const A = a?.string === k ? a : null; const B = b?.string === k ? b : null; const F = base?.string === k ? base.line : free[k];
      const w = swing?.string === k ? swing : null;
      const peak = w?.peak ?? pluckAt;
      for (let j = 0; j < rings; j += 1) {
        const s = at[j];
        let x = F[j * 2] + (A ? wa * (A.line[j * 2] - F[j * 2]) : 0) + (B ? wb * (B.line[j * 2] - F[j * 2]) : 0);
        let z = F[j * 2 + 1] + (A ? wa * (A.line[j * 2 + 1] - F[j * 2 + 1]) : 0) + (B ? wb * (B.line[j * 2 + 1] - F[j * 2 + 1]) : 0);
        const start = w ? w.node || w.last : 0; // 당기거나 떨리는 부분이 시작하는 곳
        if (w && (s > start || (w.round && w.node))) { const f = w.round ? (w.node ? -Math.sin(2 * Math.PI * s / long) : Math.sin(Math.PI * (s - start) / (long - start))) : s < peak ? (s - start) / (peak - start) : (long - s) / (long - peak); x += w.x * f; z += w.z * f; }
        const gold = Math.max(A ? wa * A.gold[j] : 0, B ? wb * B.gold[j] : 0);
        for (let i = 0; i < SIDES; i += 1) { const v = (k * rings + j) * SIDES + i; P[v * 3] = (x + N[v * 3] * r.r) * 0.001; P[v * 3 + 1] = -s * 0.001; P[v * 3 + 2] = (z + N[v * 3 + 2] * r.r) * 0.001; G[v] = gold; }
      }
    });
    g.attributes.position.needsUpdate = true; g.attributes.aGold.needsUpdate = true;
  }
  /** 지금 눌린 모양에서 줄 k 의, 너트로부터 s(mm) 되는 곳의 x, z. 떨리는 몫은 뺀다 */
  function where(k, s) {
    let j = 0; while (j < rings - 2 && at[j + 1] < s) j += 1; const t = (s - at[j]) / (at[j + 1] - at[j]); const { a, b, wa, wb, base } = held;
    const A = a?.string === k ? a.line : null; const B = b?.string === k ? b.line : null; const F = base?.string === k ? base.line : free[k]; const mid = (line, c) => line[j * 2 + c] + (line[j * 2 + 2 + c] - line[j * 2 + c]) * t;
    return [0, 1].map(c => { const f = mid(F, c); return f + (A ? wa * (mid(A, c) - f) : 0) + (B ? wb * (mid(B, c) - f) : 0); });
  }
  press(null, null, 0, 0);
  return { mesh, shape, press, where };
}
