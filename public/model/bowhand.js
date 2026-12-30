// 활을 잡은 오른손을 그린다: 활, 활에 붙어 움직이는 손, 손목 뒤를 덮는 소매. 손은 줄을 뜯는 오른손과 같은 메시를 쓰고, 활을 고른 동안에만 활의 좌표에 놓는다.
// 자료(data/bow_fr.txt 프랑스식, bow_de.txt 독일식)는 활을 처음 고를 때 받는다. 활과 손과 소매의 자리는 bow.js 가 계산한다.
import * as THREE from 'three';
import { createBowing } from './bow.js';
import { SOFT_SHADOW, replaceOrThrow, setShadowQuality, withSoftShadow } from './skin.js';

const PRESS = { fr: [0.34, 0.12, 0.32, 0.26, 0.18], de: [0.34, 0.3, 0.26, 0, 0.24] }; // 엄지부터 새끼까지 손끝에 힘이 실린 정도
const MIDDLE = 4; // 활의 가운데 자리(us 의 번호)

/** 소매 천: 부드러운 그림자를 받는다. end 는 어깨 쪽에서 사라지는 끝이다. 깊이를 적지 않아 뒤에 있는 것을 가리지 않는다. aCloth = [트인 정도, 남아 있는 정도] */
function createCloth(turn, softness, end = false) {
  const m = new THREE.MeshPhysicalMaterial({ name: end ? 'SleeveEnd' : 'Sleeve', color: 0x323f5c, roughness: 0.96, metalness: 0, sheen: 0.3, sheenRoughness: 0.5, sheenColor: new THREE.Color(0.30, 0.36, 0.50), side: THREE.DoubleSide, transparent: end, depthWrite: !end });
  m.envMapRotation = turn;
  setShadowQuality(m, 'full');
  m.onBeforeCompile = shader => {
    shader.uniforms.uShadow = { value: softness };
    shader.vertexShader = replaceOrThrow(shader.vertexShader, 'void main() {', 'attribute vec2 aCloth; varying vec2 vCloth; varying vec3 vRest;\nvoid main() { vCloth = aCloth; vRest = position * 1000.;');
    const edits = [
      ['void main() {', 'varying vec2 vCloth; varying vec3 vRest; float gSh = 1.;\nvoid main() {'],
      ['#include <shadowmap_pars_fragment>', `#include <shadowmap_pars_fragment>\n${SOFT_SHADOW}`],
      ['#include <color_fragment>', /* glsl */`
  { float a = atan( vRest.z, vRest.x ) * 28., s = vRest.y * .75; float near = 1. - smoothstep( .3, 1.1, max( fwidth( a ), fwidth( s ) ) ); // 가까이서만 보이는 짜임: 세로로 이어진 코
    float x = fract( a ) - .5, y = fract( s + abs( x ) * .9 ); diffuseColor.rgb *= mix( 1., ( .74 + .40 * smoothstep( .0, .32, .5 - abs( x ) ) ) * ( .84 + .26 * smoothstep( .08, .45, y ) ), near ); }
  diffuseColor.a *= smoothstep( 0., 1., vCloth.y );`],
      ['#include <lights_fragment_begin>', withSoftShadow(THREE.ShaderChunk.lights_fragment_begin, ' directLight.color *= gSh;')],
      ['#include <aomap_fragment>', 'reflectedLight.indirectDiffuse *= mix( vec3( .10, .10, .12 ), vec3( 1. ), clamp( vCloth.x, 0., 1. ) ); reflectedLight.directDiffuse *= mix( .3, 1., smoothstep( .02, .4, vCloth.x ) );'],
    ];
    for (const [find, replacement] of edits) shader.fragmentShader = replaceOrThrow(shader.fragmentShader, find, replacement);
  };
  m.customProgramCacheKey = () => 'sleeve';
  return m;
}
/** 면의 방향을 모아 점의 방향을 낸다 */
function normalsOf(P, F) {
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setIndex(new THREE.BufferAttribute(F, 1)); g.computeVertexNormals(); return g.attributes.normal.array;
}

/**
 * tools: { world, hand(오른손), handData, wood(활과 악기의 재질), turn, softness, joints, rest(줄의 두 끝), point(지금 눌린 줄 위의 점), modelOf, shapeSkin, dress, wear, shelf, undo, undoFaces, plus }
 */
export function createBowHand(tools) {
  const { world, hand, handData, wood, turn, softness, joints, rest, point, modelOf, shapeSkin, dress, wear, shelf, undo, undoFaces, plus } = tools;
  const kits = {}; // 받아 둔 활: fr, de
  let kit = null; // 지금 고른 활
  let worn = '';
  const skins = shelf(14);
  const cloths = [createCloth(turn, softness), createCloth(turn, softness, true)];
  const bone = name => handData.bones.findIndex(b => b.name === name);
  const FORE = bone('forearm');
  const whole = hand.meshes[0].geometry.index;
  let short = null; // 소매 속으로 들어가는 살을 뺀 세모

  /** 손목에서 cut(mm)보다 뒤에 있는 살은 소매가 덮으므로 그리지 않는다 */
  function shorten(cut) {
    const { base, index } = handData.parts.skin; const m = hand.skeleton.boneInverses[bone('wrist')].elements; const far = i => (m[1] * base[i * 3] + m[5] * base[i * 3 + 1] + m[9] * base[i * 3 + 2] + m[13]) * 1000 < cut;
    const keep = []; for (let t = 0; t < index.length; t += 3) if (!far(index[t]) && !far(index[t + 1]) && !far(index[t + 2])) keep.push(index[t], index[t + 1], index[t + 2]);
    return new THREE.BufferAttribute(Uint16Array.from(keep), 1);
  }
  function buildBow(file) {
    const { lo, s, n } = file.head; const q = undo(file.take('P', Uint16Array), 3, Uint16Array); const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(q, (x, i) => (lo[i % 3] + x * s) * 0.001), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(Float32Array.from(undo(file.take('N', Uint16Array), 3, Int16Array), x => x / 2047), 3));
    g.setAttribute('aKind', new THREE.BufferAttribute(Float32Array.from(undo(file.take('K', Uint8Array), 1, Uint8Array)), 1));
    g.setAttribute('aOpen', new THREE.BufferAttribute(Float32Array.from(undo(file.take('O', Uint8Array), 1, Uint8Array), x => x / 127), 1));
    g.setAttribute('aGold', new THREE.BufferAttribute(new Float32Array(n), 1));
    g.setIndex(new THREE.BufferAttribute(undoFaces(file.take('F', Uint16Array)), 1));
    const mesh = new THREE.Mesh(g, wood); mesh.frustumCulled = false; mesh.castShadow = mesh.receiveShadow = true;
    return mesh;
  }
  function buildSleeve(file) {
    const { lo, s, b, n } = file.head.sleeve; const P = Float32Array.from(undo(file.take('sP', Uint16Array), 3, Uint16Array), (x, i) => (lo[i % 3] + x * s) * 0.001); const B = Float32Array.from(undo(file.take('sB', Int8Array), 3, Int8Array), x => x * b * 0.001);
    const F = undoFaces(file.take('sF', Uint16Array)); const W = undo(file.take('sW', Uint8Array), 4, Uint8Array); const A = undo(file.take('sA', Uint8Array), 1, Uint8Array); const O = undo(file.take('sO', Uint8Array), 1, Uint8Array);
    const N = normalsOf(P, F); const bent = normalsOf(P.map((x, i) => x + B[i]), F); const g = new THREE.BufferGeometry(); const set = (name, a, k, whole_ = false) => g.setAttribute(name, new THREE.BufferAttribute(a, k, whole_));
    set('position', P, 3); set('normal', N, 3); set('skinWeight', W, 4, true); set('skinIndex', Uint8Array.from({ length: n * 4 }, (_, i) => i % 4), 4); set('aCloth', Float32Array.from({ length: n * 2 }, (_, i) => (i % 2 ? A[i >> 1] / 255 : O[i >> 1] / 127)), 2);
    const solid = []; const end = []; for (let t = 0; t < F.length; t += 3) (A[F[t]] + A[F[t + 1]] + A[F[t + 2]] === 765 ? solid : end).push(F[t], F[t + 1], F[t + 2]);
    g.setIndex(new THREE.BufferAttribute(F.constructor.from([...solid, ...end]), 1)); g.addGroup(0, solid.length, 0); g.addGroup(solid.length, end.length, 1); g.morphAttributes.position = [new THREE.BufferAttribute(B, 3)]; g.morphAttributes.normal = [new THREE.BufferAttribute(bent.map((x, i) => x - N[i]), 3)]; g.morphTargetsRelative = true;
    const elbow = new THREE.Vector3(0, -file.head.lower / 1000, 0); const bones = ['cuff', 'low', 'elbow', 'up'].map((name, i) => { const x = new THREE.Bone(); x.name = `sleeve-${name}`; if (i > 1) x.position.copy(elbow); x.updateMatrixWorld(true); return x; }); const skeleton = new THREE.Skeleton(bones);
    const mesh = new THREE.SkinnedMesh(g, cloths); mesh.bind(skeleton, new THREE.Matrix4()); mesh.frustumCulled = false; mesh.renderOrder = 5; mesh.castShadow = mesh.receiveShadow = true;
    const group = new THREE.Group(); group.add(...bones, mesh);
    return { group, bones, meshes: [mesh], skeleton };
  }
  /** 받은 자료로 활 하나를 만든다 */
  function learn(kind, file) {
    if (kits[kind]) return;
    const { head } = file; const bowing = createBowing(head, file.take('poses', Int16Array), joints, rest); const keys = {}; let before = null;
    for (const s of head.rows) for (const i of head.keys) {
      const name = s + i; const steps = file.take(`${name}_i`, Uint16Array); const n = steps.length; const packed = file.take(`${name}_v`, Int8Array); const v = new Int8Array(n * 4);
      for (let k = 0; k < n; k += 1) for (let c = 0; c < 3; c += 1) v[k * 4 + c] = packed[c * n + k];
      const open = file.take(`${name}_o`, Uint8Array); before = before ? plus(before, open) : open;
      const j = head.rows.indexOf(s); const f = bowing.place(j, bowing.spotOf(j, head.us[i])); const pose = { p: f.pose.p.clone(), r: f.pose.r.clone(), q: f.pose.q.map(q => q.clone()) };
      keys[name] = { pose, bend: head.bend[name], dent: { i: undo(steps, 1, Uint16Array), v, s: head.dent[name] }, open: before };
    }
    const rig = new THREE.Group(); rig.add(buildBow(file)); rig.visible = false; const sleeve = buildSleeve(file); sleeve.group.visible = false; world.add(rig, sleeve.group);
    kits[kind] = { kind, head, bowing, keys, rig, sleeve };
    short ??= shorten(head.cut);
  }
  const skinOf = name => skins(`${kit.kind}:${name}`, () => { const { pose, bend, dent, open } = kit.keys[name]; return { ...shapeSkin(handData, modelOf(pose), bend, [dent]), open: Float32Array.from(open, x => x * 2) }; });

  /** 활을 고르거나(kind) 내려놓는다(null) */
  function use(kind) {
    kit = kind ? kits[kind] : null; worn = '';
    for (const [name, k] of Object.entries(kits)) k.rig.visible = k.sleeve.group.visible = name === kind;
    hand.meshes[0].geometry.setIndex(kit ? short : whole);
    if (kit) PRESS[kind].forEach((x, i) => { hand.press[i] = x; }); else { hand.root.position.set(0, 0, 0); hand.root.quaternion.identity(); }
  }
  const wrist = new THREE.Vector3(); const way = new THREE.Quaternion();
  /** 활을 줄 번호 n, 활의 자리 spot 에 놓고 손과 소매를 맞춘다. lift: 줄에서 뜬 거리(mm) */
  function place(n, spot, lift = 0) {
    const f = kit.bowing.place(n, spot, lift, point); const { rig, sleeve } = kit;
    for (const x of [rig, hand.root]) { x.position.copy(f.p); x.quaternion.copy(f.q); }
    wear(hand, f.pose);
    const list = kit.bowing.skins(n, f.where); const key = list.map(([k, w]) => k + w.toFixed(2)).join();
    if (key !== worn) { dress(hand, list.map(([k, w]) => [skinOf(k), w]), []); worn = key; }
    const a = kit.bowing.arm(wrist.copy(f.pose.p).applyQuaternion(f.q).add(f.p), way.copy(f.q).multiply(hand.bones[FORE].quaternion), f.pose.s);
    ['cuff', 'low', 'elbow', 'up'].forEach((name, i) => { sleeve.bones[i].position.copy(a[name].p); sleeve.bones[i].quaternion.copy(a[name].q); });
    for (const m of sleeve.meshes) m.morphTargetInfluences[0] = Math.min(1, a.bend);
    return f;
  }
  /** 쉬는 틈에 할 일: 열쇠 피부를 미리 계산해 둔다. 줄 s 의 것부터 */
  const chores = s => (kit ? Object.keys(kit.keys).sort((a, b) => (b[0] === s) - (a[0] === s)).map(k => () => { if (kit?.keys[k]) skinOf(k); }) : []);
  /** 그림에서 빼거나 다시 넣는다 */
  const show = on => { if (kit) kit.rig.visible = kit.sleeve.group.visible = on; };
  return { learn, use, place, chores, show, has: kind => Boolean(kits[kind]), get kit() { return kit; }, kits, cloths, MIDDLE };
}
