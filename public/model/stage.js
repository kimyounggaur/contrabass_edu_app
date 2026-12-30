// 콘트라베이스와 두 손을 그리는 3D 무대. 손은 한 벌을 두 번 쓰고 왼손은 좌우로 뒤집는다.
// 길이 단위는 미터. 악기의 좌표는 x = 연주자 왼쪽(G현 쪽), y = 줄감개 쪽(0 은 너트), z = 지판 앞면 쪽이다. 정면에서는 이 좌표 그대로 보인다.
// 두 손이 70cm 떨어져 있어, 큰 그림에는 한 손을 담고 작은 그림(inset)에 다른 손을 함께 그린다.
import * as THREE from 'three';
import { OrbitControls } from './vendor/controls/OrbitControls.js';
import { MeshoptDecoder } from './vendor/libs/meshopt_decoder.module.js';
import { around, buildHandMeshes, readHand, shapeSkin } from './hand.js';
import { FINGERS, RING, SHAKE, clamp, createFinger, createMotion, ease, placeOf, swing } from './motion.js';
import { createNailMaterial, createPlainMaterials, createSkinMaterial, createStudio, setShadowQuality } from './skin.js';
import { BOW_MATS, buildStrings, createWood, setWoodQuality } from './bass.js';
import { STROKE, travel } from './bow.js';
import { createBowHand } from './bowhand.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);

// ───────────────────────── 파일 읽기

const SIZES = { 'hand.txt': 785380, 'body.txt': 551640, 'touch.txt': 73420, 'play.txt': 30952, 'skin_color_2k.webp': 161128, 'skin_normal_2k.webp': 694282, 'skin_surface_2k.webp': 65458, 'nail_color.webp': 982, 'nail_normal.webp': 3934 }; // 첫 화면에 필요한 것. 나머지 운지는 포지션 묶음마다(rest1~5.txt) 그 뒤에 받는다
const TOTAL = Object.values(SIZES).reduce((a, b) => a + b, 0);
let received = 0;
let report = () => {};

async function bytes(file) {
  const response = await fetch(new URL(`data/${file}`, import.meta.url));
  if (!response.ok) throw new Error(`${file} ${response.status}`);
  if (!response.body) { const all = new Uint8Array(await response.arrayBuffer()); received += SIZES[file] ?? 0; report(clamp(received / TOTAL)); return all; }
  const reader = response.body.getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); size += value.length;
    if (file in SIZES) { received += value.length; report(clamp(received / TOTAL)); }
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.length; }
  return all;
}
/** base64 로 적은 gzip 파일을 푼다 */
async function unzip(file) {
  const text = new TextDecoder().decode(await bytes(file)).trim();
  const packed = Uint8Array.from(atob(text), c => c.charCodeAt(0));
  return new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}
/** 앞에 머리말(JSON)이 붙은 묶음: take(이름, 형) 으로 꺼낸다 */
function open(buffer) {
  const n = new DataView(buffer).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, n)));
  return { head, take: (name, Type) => new Type(buffer, 4 + n + head.at[name][0], head.at[name][1]) };
}
/** 칸마다 '앞 점과의 차이'로 적은 표(칸 x 점)를 되돌린다 */
function undo(steps, columns, Type) {
  const n = steps.length / columns;
  const out = new Type(steps.length);
  for (let c = 0; c < columns; c += 1) { let v = 0; for (let i = 0; i < n; i += 1) { v += steps[c * n + i]; out[i * columns + c] = v; } }
  return out;
}
/** 세모: 첫 꼭짓점은 앞 세모와의 차이, 나머지 둘은 첫 꼭짓점과의 차이 */
function undoFaces(steps) {
  const n = steps.length / 3;
  const out = new Uint16Array(steps.length);
  let a = 0;
  for (let i = 0; i < n; i += 1) { a = (a + steps[i]) & 65535; out[i * 3] = a; out[i * 3 + 1] = a + steps[n + i]; out[i * 3 + 2] = a + steps[2 * n + i]; }
  return out;
}
const plus = (a, b) => { const o = new Uint8Array(a.length); for (let i = 0; i < o.length; i += 1) o[i] = a[i] + b[i]; return o; };
/** WebAssembly 를 막아 둔 곳에서는 느리지만 같은 일을 하는 일반 스크립트로 바꾼다 */
async function unpacker() {
  try { await MeshoptDecoder.ready; return MeshoptDecoder; } catch { return (await import('./vendor/libs/meshopt_decoder_reference.js')).MeshoptDecoder; }
}
async function picture(file, color = false) {
  const url = URL.createObjectURL(new Blob([await bytes(file)], { type: 'image/webp' }));
  const image = new Image();
  image.src = url;
  await image.decode();
  const t = new THREE.Texture(image);
  t.flipY = false;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 6;
  t.needsUpdate = true;
  return t;
}

// ───────────────────────── 보는 자리

/** 보는 자리는 play.json 에 악기 좌표(mm)로 적혀 있다. at: 가운데, from: 카메라 쪽 방향, w/h: 화면에 담을 반너비·반높이. 왼손과 엄지는 왼손이 있는 자리에, 오른손은 뜯는 줄에, 손끝은 운지에 따라 다르다 */
/** 활을 잡은 손을 보는 자리(mm). 가까이 보는 것은 활의 좌표, world 는 악기의 좌표, eye 는 자리만 활의 좌표 */
const BOW_VIEWS = {
  fr: { hold: { at: [-14, 11, 2], from: [-0.10, 0.74, 0.66], w: 84, h: 84 }, under: { at: [-6, 14, -8], from: [0.78, 0.36, -0.52], w: 78, h: 84 } },
  de: { hold: { at: [-40, 14, 2], from: [-0.05, 0.84, 0.54], w: 92, h: 86 }, under: { at: [-36, 20, -6], from: [0.35, 0.38, -0.85], w: 88, h: 92 } },
  both: { eye: { at: [-30, 10, 0], from: [0.07, 0.85, 0.53], w: 112, h: 112, eye: true }, arm: { at: [-250, -680, 0], from: [-0.42, 0.04, 1], w: 390, h: 420, world: true } },
};
const FOV = 20;
const TAN = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
const COVER = 24;
const topOf = () => 24;
const LIGHT = V(-0.42, 0.5, 0.6).normalize();
const LIGHT_SIZE = 0.16;
const HOLD = { L: 0.4, R: 0.3 }; // 두 엄지는 늘 이만큼 눌려 있다
const STEPS = [{ ratio: 2, map: 2048, shade: 'full' }, { ratio: 1.6, map: 2048, shade: 'light' }, { ratio: 1.25, map: 1024, shade: 'light' }, { ratio: 1, map: 1024, shade: 'light' }];
const OTHER = { left: 'right', thumb: 'right', right: 'left', hold: 'left', under: 'left', eye: 'left' }; // 작은 그림에 담는 자리
const CLOSE = ['hold', 'under', 'eye']; // 활 잡은 손을 가까이 보는 자리: 활을 긋는 동안 화면이 손을 따라간다
const TURN = 0.46; // 활의 자리가 이보다 프로그 쪽이면 내림활, 활끝 쪽이면 올림활로 긋는다

/** onPluck: 줄을 놓아 소리가 나는 때, onDamp: 울리던 줄을 멈추는 때(사라지는 시간을 초로 알린다), onBow: 활을 긋기 시작하는 때, onPlace: 활의 자리가 바뀔 때 */
export async function createStage(canvas, { inset = null, onProgress, onNote, onWait, onPluck, onDamp, onBow, onPlace, onFrame, still = false } = {}) {
  report = onProgress ?? report;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance', preserveDrawingBuffer: still });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.02;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;

  const [handFile, bodyFile, touchFile, playFile, color, normal, surface, nailColor, nailNormal] = await Promise.all([
    unzip('hand.txt'), unzip('body.txt'), unzip('touch.txt'), unzip('play.txt'),
    picture('skin_color_2k.webp', true), picture('skin_normal_2k.webp'), picture('skin_surface_2k.webp'), picture('nail_color.webp', true), picture('nail_normal.webp'),
  ]);
  const handData = readHand(handFile, await unpacker());

  const scene = new THREE.Scene();
  const turn = new THREE.Euler();
  const world = new THREE.Group();
  scene.add(world);
  scene.environment = createStudio(renderer);
  scene.environmentIntensity = 0.62;
  const sun = new THREE.DirectionalLight(0xfffaf4, 2.2);
  sun.castShadow = true;
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.0005;
  scene.add(sun, sun.target);
  const softness = V(0, 0, 0);

  // ── 본체, 운지, 자세, 눌린 살
  const play = JSON.parse(new TextDecoder().decode(playFile));
  const FIRST = play.first;
  const move = createMotion(play);
  const { shift } = move;
  const N = play.joints.length;
  const finger = createFinger();
  const kit = { body: null, look: null, strings: null, line: {}, shade: { L: {}, R: {} }, packed: { L: {}, R: {} }, dent: { L: {}, R: {} }, pluck: {} };
  {
    const file = open(bodyFile);
    const { lo, s, n, mats } = file.head;
    const q = undo(file.take('P', Uint16Array), 3, Uint16Array);
    const P = new Float32Array(n * 3);
    for (let i = 0; i < P.length; i += 1) P[i] = (lo[i % 3] + q[i] * s) * 0.001;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(P, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(Float32Array.from(undo(file.take('N', Uint16Array), 3, Int16Array), x => x / 2047), 3));
    g.setAttribute('aKind', new THREE.BufferAttribute(Float32Array.from(undo(file.take('K', Uint8Array), 1, Uint8Array)), 1));
    const open_ = new THREE.BufferAttribute(new Float32Array(n), 1); // 4바이트로 맞춰야 아이폰에서도 빠르다
    open_.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aOpen', open_);
    g.setAttribute('aGold', new THREE.BufferAttribute(new Float32Array(n), 1));
    g.setIndex(new THREE.BufferAttribute(undoFaces(file.take('F', Uint16Array)), 1));
    kit.look = createWood(turn, softness, [...mats, ...BOW_MATS]);
    const mesh = new THREE.Mesh(g, kit.look);
    mesh.castShadow = mesh.receiveShadow = true;
    world.add(mesh);
    kit.body = { mesh, open: open_, bare: undo(file.take('O', Uint8Array), 1, Uint8Array) }; // bare: 악기만 놓았을 때 트인 정도
    kit.strings = buildStrings(play.strings, mats.indexOf('steel'), kit.look, play.pluck.at);
    world.add(kit.strings.mesh);
    for (const id of play.order) kit.line[id] = kit.strings.shape(play.notes[id]);
    const touch = open(touchFile);
    move.learnPoses(touch.take('poses', Int16Array));
    const { place, R } = play.notes[FIRST]; // 첫 운지는 네 손가락을 모두 누른 모습이라 누른 쪽(P)의 그늘만 있으면 된다
    learnDents('L', place, touch); learnDents('R', R, touch); learnShade('L', `${place}:P`, touch); learnShade('R', R, touch);
  }
  /** 눌린 살: 점 번호와 이동. 손가락마다 따로 적혀 있다(0 = 엄지와 손바닥) */
  function learnDents(side, place, file) {
    kit.packed[side][place] = FINGERS.map((_, part) => {
      const name = `${side}_${place}_${part}`;
      if (!(name in play.dent)) return null;
      const steps = file.take(`${name}_i`, Uint16Array);
      const n = steps.length;
      const packed = file.take(`${name}_v`, Int8Array);
      const v = new Int8Array(n * 4);
      for (let k = 0; k < n; k += 1) for (let c = 0; c < 3; c += 1) v[k * 4 + c] = packed[c * n + k];
      return { i: undo(steps, 1, Uint16Array), v, s: play.dent[name] };
    });
  }
  /** 살이 트인 정도와 그 손이 본체를 가리는 몫. 왼손은 자리마다 누른 모습(P)과 든 모습(U), 하모닉스(H), 오른손은 줄마다 하나씩. 비슷한 것(before)과의 차이로 적혀 있다 */
  function learnShade(side, shape, file, before) {
    const open7 = file.take(`${side}_${shape}_o`, Uint8Array);
    const hide = file.take(`${side}_${shape}_b`, Uint8Array);
    kit.shade[side][shape] = { open7: before ? plus(open7, before.open7) : open7, hide: before ? plus(hide, before.hide) : hide };
  }
  /** 요즘 쓴 것만 남기는 상자 */
  const shelf = size => { const box = new Map(); return (key, make) => { const v = box.get(key) ?? make(); box.delete(key); box.set(key, v); if (box.size > size) box.delete(box.keys().next().value); return v; }; };
  const away_ = Float32Array.from({ length: kit.body.bare.length }, (_, i) => -1000 * kit.body.mesh.geometry.attributes.position.array[i * 3 + 1]); // 본체의 점마다 너트에서 잰 거리(mm)
  const hides = shelf(8);
  /** 왼손 모양이 본체를 가리는 몫. 1번이나 2번까지만 누른 모양은 누른 손가락 둘레는 P, 나머지는 U 를 쓴다 */
  function hideOf(shape) {
    // 엄지 포지션은 새 위치에 구운 그림자가 없으므로 움직이는 그림자만 쓴다.
    if (shape.startsWith('G-ext')) return kit.shade.R.none.hide;
    const place = placeOf(shape); const k = shape.at(-1); const { [`${place}:P`]: P, [`${place}:U`]: U, [`${place}:H`]: H } = kit.shade.L;
    if (shape === move.topOf(place)) return P.hide;
    if (k === '0') return U.hide;
    if (k === 'h') return H.hide;
    return hides(shape, () => { const edge = play.edges[place][k - 1]; const out = new Float32Array(away_.length); for (let i = 0; i < out.length; i += 1) out[i] = U.hide[i] + (P.hide[i] - U.hide[i]) * clamp((edge - away_[i]) / 8 + 0.5); return out; });
  }
  /** 왼손 모양의 살이 트인 정도 */
  function openOf(shape) {
    if (shape.startsWith('G-ext')) return openOf('G-p7:' + shape.at(-1));
    const place = placeOf(shape); const k = shape.at(-1); const { [`${place}:P`]: P, [`${place}:U`]: U, [`${place}:H`]: H } = kit.shade.L;
    if (shape === move.topOf(place)) return P.open7;
    if (k === '0') return U.open7;
    if (k === 'h') return H.open7;
    const down = play.down[shape]; return Float32Array.from(U.open7, (u, i) => { const f = owner[i]; return u + (P.open7[i] - u) * (f ? (down.includes(f) ? 1 : 0) : k / 3); });
  }
  /** 본체가 트인 정도 = 악기만 놓은 값 - 왼손이 가리는 몫 - 오른손이 가리는 몫. 두 손은 서로 떨어져 있어 따로 재서 빼도 함께 잰 것과 같다 */
  function shadeBody([a, b, t], [c, d, u]) {
    const { open: { array: O }, open: out, bare } = kit.body;
    const [A, B] = [a, b].map(hideOf); const [C, D] = [c, d].map(x => kit.shade.R[x].hide);
    for (let i = 0; i < O.length; i += 1) O[i] = Math.max(0, bare[i] - (A[i] * (1 - t) + B[i] * t) - (C[i] * (1 - u) + D[i] * u)) / 127;
    out.needsUpdate = true;
  }
  // ── 손: 같은 손을 두 번 만들고 왼손은 좌우로 뒤집는다
  const boneAt = name => handData.bones.findIndex(b => b.name === name);
  const FORE = boneAt('forearm');
  const WRIST = boneAt('wrist');
  const JOINTS = play.joints.map(boneAt);
  const WRIST_J = play.joints.indexOf('wrist');
  function buildHand(side) {
    const root = new THREE.Group();
    root.scale.x = side === 'L' ? -1 : 1;
    world.add(root);
    const press = new Float32Array(5); // 엄지부터 새끼까지 손끝이 눌린 정도
    const skin = createSkinMaterial({ color, normal, surface }, press, softness);
    const nail = createNailMaterial({ color: nailColor, normal: nailNormal }, press, softness);
    const { group, bones, skeleton, meshes } = buildHandMeshes(handData, { skin, nail });
    root.add(group);
    const hand = { side, root, press, skin, nail, bones, skeleton, wristAt: bones[WRIST].position.clone(), meshes, shells: [], base: null };
    for (const mesh of meshes) {
      const isNail = mesh.name === 'nail';
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.renderOrder = isNail ? 2 : 3;
      // 비치는 손: 깊이만 먼저 그려 겉면 한 겹만 비치게 한다
      const shell = new THREE.SkinnedMesh(mesh.geometry, new THREE.MeshBasicMaterial({ colorWrite: false, side: isNail ? THREE.DoubleSide : THREE.FrontSide }));
      shell.bind(skeleton, mesh.bindMatrix);
      shell.material.transparent = true;
      shell.renderOrder = 1;
      shell.frustumCulled = false;
      shell.visible = false;
      group.add(shell);
      hand.shells.push(shell);
    }
    return hand;
  }
  const hands = { R: buildHand('R'), L: buildHand('L') };
  kit.shade.R.none = { hide: new Uint8Array(away_.length) }; // 활 잡은 손은 악기에서 멀어 본체를 가리는 몫을 따로 두지 않는다

  // ── 자세를 손에 입힌다
  const back = new THREE.Quaternion();
  const reach = V(0, 0, 0);
  function wear(hand, pose) {
    for (let i = 0; i < N; i += 1) hand.bones[JOINTS[i]].quaternion.copy(pose.q[i]);
    const fore = hand.bones[FORE];
    fore.quaternion.copy(pose.r).multiply(back.copy(pose.q[WRIST_J]).invert());
    fore.position.copy(pose.p).sub(reach.copy(hand.wristAt).applyQuaternion(fore.quaternion));
  }

  // ── 피부: 모양마다 한 번만 계산해 둔다
  const PIECES = ['skin', 'nail'];
  const inverse = hands.R.skeleton.boneInverses;
  const inHand = new THREE.Matrix4();
  /** 뼈마다 '묶이기 전 자리 → 그 자세'의 행렬 */
  function modelOf(pose) {
    const hand = hands.R;
    const was = hand.bones.map(b => [b.position.clone(), b.quaternion.clone()]);
    wear(hand, pose);
    const whole = b => { hand.bones[b].updateMatrix(); const { parent } = handData.bones[b]; return parent < 0 ? hand.bones[b].matrix.clone() : whole(parent).multiply(hand.bones[b].matrix); };
    const model = new Float32Array(hand.bones.length * 12);
    for (let b = 0; b < hand.bones.length; b += 1) { const e = inHand.multiplyMatrices(whole(b), inverse[b]).elements; for (let r = 0; r < 3; r += 1) for (let c = 0; c < 4; c += 1) model[b * 12 + r * 4 + c] = e[c * 4 + r]; }
    hand.bones.forEach((b, n) => { b.position.copy(was[n][0]); b.quaternion.copy(was[n][1]); });
    return model;
  }
  const look = (side, name) => (side === 'L' ? { pose: move.poseOf(name), w: play.shapes[name] } : { pose: move.poses.R[name].H, w: play.bends[name].H });
  const skins = { L: shelf(28), R: shelf(12) }; // 피부 하나가 0.8MB 라, 요즘 쓴 것만 남긴다
  /** 눌리지 않은 피부. 왼손은 모양, 오른손은 줄에 건 모습마다 하나 */
  function skinOf(side, name) {
    return skins[side](name, () => { const { pose, w } = look(side, name); return { ...shapeSkin(handData, modelOf(pose), w), open: Float32Array.from(side === 'L' ? openOf(name) : kit.shade.R[name[0]].open7, x => x * 2) }; });
  }
  const owner = (() => { // 점마다 어느 손가락의 살인지(0 = 엄지와 손바닥)
    const { n, joint, weight } = handData.parts.skin; const finger = handData.bones.map(b => Math.max(0, FINGERS.findIndex(f => b.name.startsWith(`${f}-finger-phalanx`))));
    return Uint8Array.from({ length: n }, (_, i) => { let k = 0; for (let c = 1; c < 4; c += 1) if (weight[i * 4 + c] > weight[i * 4 + k]) k = c; return finger[joint[i * 4 + k]]; });
  })();
  /** 눌려서 달라지는 점만 손가락마다 따로 둔다. 손가락이 떨어지면 그 몫이 먼저 사라진다 */
  function dentOf(side, place) {
    if (kit.dent[side][place]) return kit.dent[side][place];
    if (!kit.packed[side][place]) return (kit.dent[side][place] = FINGERS.map(() => ({ ids: new Uint32Array(0), P: [], N: [] }))); // 살짝 댄 손끝은 살이 눌리지 않는다
    const name = side === 'R' ? place : place.endsWith('!') ? `${place.slice(0, -1)}:h` : move.topOf(place); const { pose, w } = look(side, name);
    const packed = kit.packed[side][place]; const plain = skinOf(side, name).skin; const full = shapeSkin(handData, modelOf(pose), w, packed.filter(Boolean)).skin;
    const part = owner.slice(); packed.forEach((p, f) => p?.i.forEach(i => { part[i] = f; }));
    const out = FINGERS.map(() => ({ ids: [], P: [], N: [] }));
    for (let i = 0; i < part.length; i += 1) {
      const p = [0, 1, 2].map(c => full.P[i * 3 + c] - plain.P[i * 3 + c]); const q = [0, 1, 2].map(c => full.N[i * 3 + c] - plain.N[i * 3 + c]);
      if (Math.hypot(...p) > 1e-6 || Math.hypot(...q) > 0.004) { const o = out[part[i]]; o.ids.push(i * 3); o.P.push(...p); o.N.push(...q); }
    }
    kit.dent[side][place] = out.map(o => ({ ids: Uint32Array.from(o.ids), P: Float32Array.from(o.P), N: Float32Array.from(o.N) }));
    return kit.dent[side][place];
  }
  // 뜯는 동안에는 오른손 검지만 움직인다. 검지 둘레의 점만 다시 계산해, 줄에 건 모습과의 차이로 둔다
  const NEAR = around(handData, play.joints.flatMap((name, j) => (name.startsWith('index-finger-phalanx') ? [JOINTS[j]] : [])), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 56]);
  function pluckOf(key) {
    if (kit.pluck[key]) return kit.pluck[key];
    const hook = skinOf('R', key); const out = {};
    for (const q of 'PSFO') {
      const s = shapeSkin(handData, modelOf(move.poses.R[key][q]), play.bends[key][q], [], NEAR);
      out[q] = PIECES.map(name => { const { ids } = NEAR[name]; const P = new Float32Array(ids.length * 3); const D = new Float32Array(ids.length * 3); ids.forEach((i, j) => { for (let c = 0; c < 3; c += 1) { P[j * 3 + c] = s[name].P[i * 3 + c] - hook[name].P[i * 3 + c]; D[j * 3 + c] = s[name].N[i * 3 + c] - hook[name].N[i * 3 + c]; } }); return { P, N: D }; });
    }
    kit.pluck[key] = out;
    return out;
  }

  /** 피부 몇 가지를 몫대로 섞어 메시에 써넣고, 눌린 살 조각을 남아 있는 정도만큼 더한다. list: [[피부, 몫]], dents: [[조각, 정도]] */
  function dress(hand, list, dents) {
    const [[a, x], [b, y] = [a, 0], ...more] = list.filter(([, w]) => w > 0);
    PIECES.forEach((name, k) => {
      const { position, normal: way, aSkin } = hand.meshes[k].geometry.attributes;
      const P = position.array; const D = way.array; const A = a[name]; const B = b[name];
      if (!y) { P.set(A.P); D.set(A.N); } else for (let i = 0; i < P.length; i += 1) { P[i] = A.P[i] * x + B.P[i] * y; D[i] = A.N[i] * x + B.N[i] * y; }
      for (const [{ [name]: C }, w] of more) for (let i = 0; i < P.length; i += 1) { P[i] += C.P[i] * w; D[i] += C.N[i] * w; }
      if (name === 'skin') {
        for (const [dent, g] of dents) if (g > 0) dent.ids.forEach((at, i) => { for (let c = 0; c < 3; c += 1) { P[at + c] += dent.P[i * 3 + c] * g; D[at + c] += dent.N[i * 3 + c] * g; } });
        const L = aSkin.array;
        for (let i = 0; i < a.open.length; i += 1) { let o = a.open[i] * x + b.open[i] * y; for (const [{ open }, w] of more) o += open[i] * w; L[i * 4] = o; }
        aSkin.needsUpdate = true;
      }
      position.needsUpdate = true; way.needsUpdate = true;
    });
  }

  // ── 나머지 손 모양의 눌림과 그늘을 포지션 묶음마다 읽는다. 자리 옮기기의 격자와 오른손의 길은 첫 묶음에 있다
  const loaded = new Set();
  function learn(buffer, group) {
    const file = open(buffer);
    for (const place of file.head.places) { if (!kit.packed.L[place]) learnDents('L', place, file); if (`L_${place}!_3` in play.dent) learnDents('L', `${place}!`, file); }
    if (!group) {
      for (const key of Object.keys(play.bends)) if (!kit.packed.R[key]) learnDents('R', key, file);
      for (const [key, count] of file.head.paths) move.learnPath(key, count, file.take(key, Int16Array));
      move.learnGrid(file.take('grid', Int16Array));
    }
    for (const side of 'RL') for (const [shape, before] of file.head.order[side]) learnShade(side, shape, file, kit.shade[side][before]);
    loaded.add(group);
  }
  /** 그 운지로 갈 자료를 다 받았는지 */
  const ready = note => note === FIRST || (loaded.has(0) && loaded.has(play.notes[note].group));
  /** 나머지 손 모양은 첫 모습을 그린 뒤에 차례로 받는다. 기다리는 운지가 있으면 그 묶음부터 받는다. 받지 못하면 다시 부를 수 있다 */
  let more = null;
  function learnRest() {
    if (state.whole) return Promise.resolve();
    const next = () => [0, state.wait ? play.notes[state.wait].group : 0, ...play.groups.keys()].find(g => !loaded.has(g));
    more ??= (async () => {
      for (let g = next(); g !== undefined; g = next()) { learn(await unzip(`rest${g + 1}.txt`), g); if (state.wait && ready(state.wait)) setNote(state.wait); else if (!g) ahead(); }
      state.whole = true;
    })().finally(() => { more = null; });
    return more;
  }

  // ── 상태와 움직임
  // shape: 왼손 모양, grip: 오른손이 건 줄, plucked: 줄을 놓은 때(performance.now). 아직 뜯지 않았으면 null
  const state = { right: 'pluck', note: null, shape: null, grip: null, ghost: false, view: 'left', move: null, next: null, fly: null, wait: null, whole: false, plucked: null };
  /** 왼손을 모양 a 와 b 사이 s 에 놓는다. 돌려주는 값: 본체의 그늘에 쓸 두 모양과 섞는 정도, 앞뒤 운지의 줄이 눌린 정도 */
  function setLeft(a, b, s) {
    const hand = hands.L; const { pose, mix, dents, tips, off, on } = move.left(a, b, s);
    wear(hand, pose);
    dress(hand, mix[0] === mix[1] ? [[skinOf('L', mix[0]), 1]] : [[mix[0], 1 - mix[2]], [mix[1], mix[2]]].filter(([, w]) => w > 0).map(([x, w]) => [skinOf('L', x), w]), dents.map(([name, f, g]) => [dentOf('L', name)[f], g]));
    tips.forEach((g, f) => { hand.press[f] = g * (f ? 0.75 : HOLD.L); });
    return { mix, off, on };
  }

  // ── 오른손: 손목과 엄지는 줄을 건너갈 때만 움직이고, 뜯을 때는 검지만 움직인다
  const sum = list => list.reduce((n, [, w]) => n + w, 0);
  /** 검지 둘레만 다시 놓는다. grip: 지금 줄 높이의 걸기와 몫, k: 뜯는 모습이 남은 정도 */
  function addIndex(hand, grip, k, reset) {
    PIECES.forEach((name, m) => {
      const { ids } = NEAR[name]; const { position, normal: way } = hand.meshes[m].geometry.attributes; const P = position.array; const D = way.array;
      if (reset) grip.forEach(([key, w], n) => { const base = skinOf('R', key)[name]; for (const i of ids) for (let c = i * 3; c < i * 3 + 3; c += 1) { P[c] = (n ? P[c] : 0) + base.P[c] * w; D[c] = (n ? D[c] : 0) + base.N[c] * w; } });
      for (const [key, x] of grip) for (const [q, w] of finger.parts) { const add = pluckOf(key)[q][m]; const g = w * k * x; ids.forEach((i, j) => { for (let c = 0; c < 3; c += 1) { P[i * 3 + c] += add.P[j * 3 + c] * g; D[i * 3 + c] += add.N[j * 3 + c] * g; } }); }
      position.needsUpdate = true; way.needsUpdate = true;
    });
  }
  /** 오른손을 줄 c 에 건 모습과 d 에 건 모습 사이 s 에 놓는다. levels: 두 줄이 뜯는 곳에서 내려간 거리(mm) */
  function setRight(c, d, s, levels) {
    const hand = hands.R; const { pose, skins: mix, grip, index, thumb, tip } = move.right(c, d, s, finger, levels);
    wear(hand, pose);
    const key = c === d ? grip.map(([k, w]) => k + w.toFixed(3)).join() : null;
    if (!key || hand.base !== key) dress(hand, mix.map(([k, w]) => [skinOf('R', k), w]), thumb.map(([k, g]) => [dentOf('R', k)[0], g]));
    if (key) addIndex(hand, grip, 1, true); else if (index > 0) addIndex(hand, grip, index, false);
    hand.base = key;
    hand.press[0] = HOLD.R * clamp(sum(thumb)); hand.press[1] = 0.7 * tip;
    return [c, d, c === d ? 1 : shift(s)];
  }

  // ── 줄: 짚은 모양에, 당기거나 울리는 만큼 옆으로 더한다
  const cords = { a: null, b: null, wa: 0, wb: 1, base: null };
  /** 줄 name 이 뜯는 곳에서 내려간 거리(mm). 오른손 검지가 이 높이를 따라간다 */
  function levelOf(name) { const k = play.strings.findIndex(x => x.name === name); const { a, b, wa, wb, base } = cords; const low = base?.string === k ? base.drop : 0; const by = (x, w) => (x?.string === k ? w * (x.drop - low) : 0); return low + by(a, wa) + by(b, wb); }
  const ring = { on: false, bow: false, t: 0, wide: 0, hush: 1, quiet: false };
  const zeroShift = V(0, 0, 0);
  function placeRight(a, b, t) {
    if (bowing()) hands.R.root.position.set(0, 0, 0);
    else hands.R.root.position.lerpVectors(a.shiftR ?? zeroShift, b.shiftR ?? zeroShift, t);
  }
  function drawStrings() {
    const [x, , z] = play.hooks[state.grip].pull; const by = ring.on ? ring.wide * ring.hush * (ring.bow ? Math.cos(2 * Math.PI * SHAKE * ring.t) : swing(ring.t)) : bowing() ? 0 : finger.pull(play.pluck); let aside = null;
    if (by) { const { string, last, node } = ring.on ? ring.line : cords.b; const way = ring.on ? ring.way : [x, z]; aside = { string, last, node, x: way[0] * by, z: way[1] * by, round: ring.on }; }
    if (aside) aside.peak = play.notes[state.note].pluckAt;
    kit.strings.press(cords.a, cords.b, cords.wa, cords.wb, cords.base, aside);
  }
  /** 줄이 손끝에서 빠져나온다: 이때부터 울린다 */
  function release() {
    const line = kit.line[state.note]; const [x, , z] = play.hooks[state.grip].pull;
    Object.assign(ring, { on: true, bow: false, t: 0, hush: 1, quiet: false, line, way: [x, z], wide: move.wide(line.string, line.node || line.last) });
    state.plucked = performance.now();
    onPluck?.(state.note);
  }
  /** 울리던 줄을 멈춘다. fade: 소리가 사라지는 시간(초) */
  function damp(fade) { if (ring.on && !ring.quiet) { ring.quiet = true; ring.fade = fade; onDamp?.(fade); } }
  function stepFinger(dt) {
    const got = finger.step(dt);
    if (got?.free) release();
    if (got?.hook) damp(0.12); // 검지가 줄에 닿으면 울림이 멎는다
    return Boolean(got);
  }
  function stepRing(dt) {
    if (!ring.on) return false;
    ring.t += dt;
    if (ring.quiet) ring.hush *= Math.exp(-dt / (ring.fade * 0.4)); else if (ring.bow) ring.hush = Math.min(1, ring.t / 0.16); // 활로 켜는 소리는 천천히 일어나 긋는 동안 이어진다
    if (!ring.bow && ring.t > RING && finger.b === 'F' && finger.u >= 1 && !finger.todo.length) finger.todo = ['O', 'H'];
    if ((ring.quiet && ring.hush < 0.03) || (!ring.bow && ring.t > RING + 1)) ring.on = false;
    return true;
  }
  /** 검지로 줄을 뜯거나, 활을 한 번 긋는다 */
  function pluck() { state.plucked = null; if (bowing()) stroke(); else finger.pluck(); wake(); }

  // ── 활: 오른손을 활로 바꾸면(setHand) 그때 자료를 받는다. 활은 줄 번호 n(0 E ~ 3 G)과 활의 자리 spot 으로 놓인다
  const bowing = () => state.right !== 'pluck';
  const numberOf = name => 'EADG'.indexOf(name);
  const held = createBowHand({ world, hand: hands.R, handData, wood: kit.look, turn, softness, joints: N, rest: play.strings, point: (name, s) => kit.strings.where(play.strings.findIndex(x => x.name === name), s), modelOf, shapeSkin, dress, wear, shelf, undo, undoFaces, plus });
  /** way: 1 내림활(프로그에서 활끝으로), -1 올림활. stroke: 지금 긋는 구간과 때, goal: 손으로 고른 활의 자리, lift: 줄에서 뜬 거리(mm) */
  const arco = { n: 2, spot: 0.3, way: 1, stroke: null, goal: null, lift: 0, enter: 0, seen: new THREE.Vector3() };
  /** 활과 손을 지금 값에 맞춰 놓는다. 손을 가까이 보고 있으면 화면도 손이 옮겨 간 만큼 따라간다 */
  function putBow() {
    const { frame } = held.kit.bowing; const was = away.copy(frame.p); held.place(arco.n, arco.spot, arco.lift); was.subVectors(frame.p, was);
    if (CLOSE.includes(state.view) && !state.move) { controls.target.add(was); camera.position.add(was); if (state.fly) { state.fly.a.at.add(was); state.fly.b.at.add(was); } }
    small.stale = true; onPlace?.({ u: frame.u, way: arco.way, on: Boolean(arco.stroke) });
  }
  /** 활을 긋는다. 활의 자리에 맞춰 내림활이나 올림활을 고른다 */
  function stroke() {
    const { bowing: B } = held.kit; const at = arco.spot; const { u } = B.frame; arco.goal = null; arco.way = u < TURN ? 1 : -1;
    const to = B.spotOf(numberOf(state.grip), arco.way > 0 ? Math.max(STROKE.far, u + 0.2) : Math.min(STROKE.near, u - 0.2)); arco.stroke = { from: at, to, t: 0 };
    const line = kit.line[state.note]; const x = away.set(1, 0, 0).applyQuaternion(B.frame.q);
    Object.assign(ring, { on: true, bow: true, t: 0, hush: 0, quiet: false, line, way: [x.x, x.z], wide: move.wide(line.string, line.node || line.last) * 0.75 });
    state.plucked = performance.now(); onBow?.(state.note, STROKE.time);
  }
  /** 활이 dt 초만큼 움직인다. 움직였는지 돌려준다 */
  function stepBow(dt) {
    if (!bowing()) return false;
    let moved = false;
    if (arco.enter > 0) { arco.enter = Math.max(0, arco.enter - dt / 0.5); arco.lift = 70 * ease(arco.enter); moved = true; if (!arco.enter && !state.move && !state.next) pluck(); }
    if (arco.stroke) { const s = arco.stroke; s.t = Math.min(1, s.t + dt / STROKE.time); arco.spot = s.from + (s.to - s.from) * travel(s.t); if (s.t >= 1) { arco.stroke = null; damp(0.16); } moved = true; }
    else if (arco.goal !== null) { const by = arco.goal - arco.spot; arco.spot += Math.abs(by) < 0.002 ? by : by * (1 - Math.exp(-dt / 0.07)); if (arco.spot === arco.goal) arco.goal = null; moved = true; }
    if (moved) putBow();
    return moved;
  }
  /** 긋던 활을 멈춘다 */
  function halt(fade = 0.1) { if (arco.stroke) { arco.stroke = null; damp(fade); } }
  /** 손으로 활의 자리를 고른다. u: 지금 줄에 닿는 활털의 자리(0 프로그 ~ 1 활끝) */
  function setSpot(u) { if (!bowing()) return; halt(); arco.goal = held.kit.bowing.spotOf(numberOf(state.grip), u); wake(); }
  /** 오른손을 바꾼다: pluck 뜯기, fr 프랑스식 활, de 독일식 활 */
  let handRequest = 0;
  async function setHand(kind, quiet = false) {
    const request = ++handRequest;
    if (kind !== 'pluck' && !held.has(kind)) held.learn(kind, open(await unzip(`bow_${kind}.txt`)));
    if (request !== handRequest || kind === state.right) return;
    halt(0.05); damp(0.05); ring.on = false; finger.lay('H', 'H', 1); hands.R.base = null; state.right = kind;
    held.use(kind === 'pluck' ? null : kind);
    placeRight(play.notes[state.note], play.notes[state.note], 1);
    const swap = kind === 'pluck' ? (CLOSE.includes(state.view) || state.view === 'arm' ? 'right' : null) : ['right', 'tip', 'thumb'].includes(state.view) ? 'hold' : null; if (swap) { if (goal.view) goal.view = swap; state.view = swap; } // 바꾼 손에는 없는 자리였으면 그 손의 자리로
    if (kind === 'pluck') setRight(state.grip, state.grip, 1, [levelOf(state.grip), 0]);
    else { arco.n = numberOf(state.grip); arco.spot = held.kit.bowing.spotOf(arco.n, STROKE.near + 0.03); arco.goal = null; arco.enter = calm || quiet ? 0 : 1; arco.lift = calm || quiet ? 0 : 70; putBow(); }
    shadeBody([state.shape, state.shape, 1], restOf(state.grip)); drawStrings(); small.stale = true; ahead(); wake();
  }
  /** 본체의 그늘에 쓸 오른손 */
  const restOf = grip => (bowing() ? ['none', 'none', 1] : [grip, grip, 1]);

  function advance(u) {
    const { from, to, a, b, c, d, replay } = state.move;
    const s = replay ? ease(clamp(Math.abs(2 * u - 1))) : ease(clamp(u));
    const { mix, off, on } = setLeft(a, b, s);
    // 같은 줄, 같은 자리에서 손가락만 바뀌면 함께 짚은 곳까지는 줄이 그대로 눌려 있다
    const [A, B] = [play.notes[from], play.notes[to]]; const same = from !== to && A.string === B.string && placeOf(a) === placeOf(b); const depth = ({ k }) => (k === 'h' ? 0 : k);
    Object.assign(cords, from === to ? { a: null, b: kit.line[to], wa: 0, wb: replay ? on : 1, base: null } : { a: kit.line[from], b: kit.line[to], wa: off, wb: on, base: same ? kit.line[depth(A) < depth(B) ? from : to] : null });
    drawStrings();
    let placed = restOf(d);
    placeRight(A, B, shift(s));
    if (bowing()) { arco.n = numberOf(c) + (numberOf(d) - numberOf(c)) * (c === d ? 1 : shift(s)); putBow(); } else placed = setRight(c, d, c === d ? 1 : s, [levelOf(c), levelOf(d)]); // 활은 줄을 떠나지 않고 굴러 건너간다
    if (c !== d || a !== b || from === to) shadeBody(mix, placed);
    small.stale = true;
  }
  let calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  /** 지금 자리에서 그 운지까지 가는 데 걸리는 시간(초) */
  const timeTo = note => move.timeOf(state.shape, move.shapeFor(note, state.shape), state.grip, play.notes[note].R, finger.rest);
  const busyHand = () => (bowing() ? arco.enter > 0 || (arco.stroke && arco.stroke.t * STROKE.time < 0.3) : finger.busy);
  /** 고른 운지로 두 손을 옮기고 줄을 뜯는다. 움직이는 중에 다른 운지를 고르면, 지금 움직임을 마친 뒤 이어서 간다. quiet: 뜯지 않는다 */
  function setNote(note, { instant = false, quiet = false } = {}) {
    if (!ready(note)) { state.wait = note; onWait?.(note); return; } // 아직 받는 중이면 받은 뒤에 간다
    state.wait = null;
    // 돌려 본 다음 음을 바꿔도 새 위치를 놓치지 않도록, 같은 방향과 거리로 따라간다.
    const follow = !goal.view && note !== state.note && state.note && !play.views[state.view];
    const followFrame = () => {
      const current = frameFor(state.view);
      const delta = camera.position.clone().sub(controls.target);
      return { ...current, far: delta.length(), dir: delta.normalize(), roll: camera.up.x / camera.up.y };
    };
    if (instant || calm || !state.note) {
      const shape = move.shapeFor(note, state.shape, instant || !state.note); const { R } = play.notes[note];
      arco.stroke = null; arco.lift = arco.enter = 0; damp(0.05); ring.on = false; finger.lay('H', 'H', 1); hands.R.base = null;
      Object.assign(state, { note, shape, grip: R, next: null, plucked: null, move: { from: note, to: note, a: shape, b: shape, c: R, d: R, u: 1, time: 0, quiet: true } });
      advance(1); state.move = null;
      if (goal.view) flyTo(frameFor(goal.view), true);
      else if (follow) flyTo(followFrame(), true);
      onNote?.(note);
      if (!quiet) { state.plucked = performance.now(); if (bowing()) onBow?.(note, STROKE.time); else onPluck?.(note); }
      wake();
      return;
    }
    if (state.move || busyHand()) { state.next = note; return; } // 뜯는 중이면 줄을 놓은 뒤에, 활을 막 긋기 시작했으면 조금 더 그은 뒤에 간다
    halt(0.09);
    if (note === state.note) {
      if (quiet) return;
      if (!play.notes[note].k) { pluck(); return; }
      damp(0.1);
      finger.back();
      state.move = { from: note, to: note, a: placeOf(state.shape) + ':0', b: state.shape,
        c: state.grip, d: state.grip, u: 0, time: 0.5, replay: true, quiet: false };
      wake();
      return;
    }
    const from = state.note; const a = state.shape; const c = state.grip; const b = move.shapeFor(note, a); const d = play.notes[note].R;
    state.move = { from, to: note, a, b, c, d, u: 0, time: timeTo(note), quiet };
    damp(a === b ? 0.4 : 0.14);
    if (c === d && !bowing()) finger.back(); else finger.todo = [];
    Object.assign(state, { note, shape: b, grip: d, plucked: null });
    if (goal.view) { if (bowing() && CLOSE.includes(goal.view)) seeing = foresee(d); flyTo(frameFor(goal.view), false, state.move.time, true); seeing = null; } // 손을 보고 있으면 화면이 손을 따라간다
    else if (follow) flyTo(followFrame(), false, state.move.time, true);
    onNote?.(note);
    wake();
  }

  // ── 카메라
  const size = { w: 1, h: 1 };
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.05, 14);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;
  controls.rotateSpeed = 0.9;
  controls.minDistance = 0.12;
  controls.maxDistance = 9;
  const goal = { view: null };
  /** 보는 자리: 왼손과 엄지는 왼손이 있는 자리, 오른손은 뜯는 줄, 손끝은 누르는 손끝(개방현은 뜯는 손끝) */
  const spot = (name, shape = state.shape) => (bowing() ? bowView(name) : null) ?? play.views[name] ?? (name === 'right' ? play.hooks[state.grip].right : name === 'tip' ? play.notes[state.note].tip ?? play.hooks[state.grip].tip : play.looks[placeOf(shape)][name]);
  /** 활 잡은 손을 보는 자리. 가까이 보는 자리는 활의 좌표로 적혀 있어 어느 줄에서나 손이 같은 쪽에서 보인다 */
  function bowView(name) {
    const view = BOW_VIEWS[state.right][name === 'right' ? 'hold' : name] ?? BOW_VIEWS.both[name]; if (!view) return null;
    const { p, q } = seeing ?? held.kit.bowing.frame; const world_ = view.world; const at = V(...view.at); const dir = V(...view.from);
    if (!world_) { at.multiplyScalar(0.001).applyQuaternion(q).add(p).multiplyScalar(1000); if (!view.eye) dir.applyQuaternion(q); }
    return { at: at.toArray(), from: dir.toArray(), w: view.w, h: view.h };
  }
  let seeing = null; // 곧 옮겨 갈 활의 자리
  /** 그 줄로 건너간 뒤의 활의 자리 */
  function foresee(grip) { const { bowing: B } = held.kit; const f = B.place(numberOf(grip), arco.spot, 0); const got = { p: f.p.clone(), q: f.q.clone() }; B.place(arco.n, arco.spot, arco.lift); return got; }
  function frameFor(name) {
    const { at, from: dir, w, h } = spot(name);
    if (name === 'left') {
      const focus = V(...at).multiplyScalar(.001);
      focus.x -= .009;
      focus.y -= .014;
      return { at: focus, dir: V(.34, .54, 1).normalize(), far: Math.max(.68, .77 / camera.aspect), roll: -.31 };
    }
    return { at: V(...at).multiplyScalar(0.001), dir: V(...dir).normalize(), far: Math.max((h * 0.001) / (TAN * (1 - (COVER + topOf(size.h)) / size.h)), (w * 0.001) / (TAN * camera.aspect)) };
  }
  function place(f) { camera.up.set(f.roll || 0, 1, 0).normalize(); controls.target.copy(f.at); camera.position.copy(f.at).addScaledVector(f.dir, f.far); controls.update(); }
  /** 그 자리로 옮겨 간다. time 을 주면 손이 움직이는 시간에 맞춘다 */
  function flyTo(f, instant, time, follow = false) {
    if (instant || calm) { place(f); state.fly = null; wake(); return; }
    const d = camera.position.clone().sub(controls.target);
    const far = d.length();
    state.fly = { a: { at: controls.target.clone(), dir: d.divideScalar(far), far, roll: camera.up.x / camera.up.y }, b: f, u: 0 };
    state.fly.angle = state.fly.a.dir.angleTo(f.dir);
    state.fly.follow = follow && time !== undefined; // 손을 따라갈 때는 손이 옮겨 가는 때에 맞춘다
    state.fly.length = time ?? 0.7 + 0.25 * state.fly.angle / Math.PI + 0.3 * clamp(f.at.distanceTo(controls.target));
    wake();
  }
  const twist = new THREE.Spherical();
  function stepFly(dt) {
    const f = state.fly;
    f.u = Math.min(1, f.u + dt / f.length);
    const t = f.follow ? shift(ease(f.u)) : ease(f.u);
    camera.up.set(f.a.roll + ((f.b.roll || 0) - f.a.roll) * t, 1, 0).normalize();
    controls.target.lerpVectors(f.a.at, f.b.at, t);
    const A = new THREE.Spherical().setFromVector3(f.a.dir); // 위아래가 뒤집히지 않게 각도로 돈다
    const B = new THREE.Spherical().setFromVector3(f.b.dir);
    let by = B.theta - A.theta;
    if (by > Math.PI) by -= 2 * Math.PI; else if (by < -Math.PI) by += 2 * Math.PI;
    twist.set(1, A.phi + (B.phi - A.phi) * t, A.theta + by * t);
    const far = Math.exp(Math.log(f.a.far) * (1 - t) + Math.log(f.b.far) * t) * (1 + 0.12 * Math.sin(Math.PI * t) * f.angle / Math.PI);
    camera.position.setFromSpherical(twist).multiplyScalar(far).add(controls.target);
    if (f.u >= 1) state.fly = null;
  }
  function setView(name, { instant = false } = {}) { state.view = goal.view = name; small.stale = true; flyTo(frameFor(name), instant, state.move && !play.views[name] ? state.move.time * (1 - state.move.u) : undefined); }

  function setGhost(on) {
    state.ghost = on;
    for (const hand of Object.values(hands)) {
      hand.skin.userData.ghost.value = on ? 1 : 0;
      hand.nail.transparent = on; hand.nail.opacity = on ? 0.4 : 1; hand.nail.needsUpdate = true;
      for (const m of hand.meshes) m.castShadow = !on;
      for (const s of hand.shells) s.visible = on;
    }
    wake();
  }

  // ── 그리기: 움직일 때만 그린다
  const quality = { step: 0, slow: 0, count: 0 };
  const spin = new THREE.Matrix4();
  const away = V(0, 0, 0);
  function useStep(i, moving = true) {
    const s = STEPS[i];
    const ratio = Math.min(globalThis.devicePixelRatio || 1, moving ? s.ratio : 2);
    if (Math.abs(renderer.getPixelRatio() - ratio) > 0.01) renderer.setPixelRatio(ratio);
    if (sun.shadow.mapSize.x !== s.map) { sun.shadow.mapSize.setScalar(s.map); sun.shadow.map?.dispose(); sun.shadow.map = null; }
  }
  /** 빛은 보는 사람을 따라다닌다. 그 자리에 맞춰 그림자를 다시 만들고 그린다 */
  function paint(eye, at) {
    eye.updateMatrixWorld();
    const cover = clamp(eye.position.distanceTo(at) * TAN * Math.max(1, eye.aspect) * 1.35, 0.27, 1.3);
    const c = sun.shadow.camera; const deep = Math.max(1.12, cover * 2.2);
    if (Math.abs(c.right - cover) > cover * 0.02) { c.left = c.bottom = -cover; c.right = c.top = cover; c.near = 0.1; c.far = deep * 2; c.updateProjectionMatrix(); }
    softness.set(((deep * 2 - 0.1) * LIGHT_SIZE) / (cover * 2), 0.0006 * 0.36 / cover, 0.009 * 0.36 / cover);
    sun.target.position.copy(at);
    sun.position.copy(at).addScaledVector(away.copy(LIGHT).applyQuaternion(eye.quaternion), deep);
    turn.setFromRotationMatrix(spin.makeRotationFromQuaternion(eye.quaternion).transpose());
    scene.environmentRotation.copy(turn);
    renderer.shadowMap.needsUpdate = true;
    scene.updateMatrixWorld();
    for (const h of Object.values(hands)) for (const m of h.meshes) m.skeleton.update();
    held.kit?.sleeve.skeleton.update();
    renderer.render(scene, eye);
  }
  // ── 작은 그림: 다른 손을 함께 보여 준다. 손이 움직이거나 자리를 바꿀 때만 다시 그린다
  const small = { eye: new THREE.PerspectiveCamera(FOV, 1, 0.05, 14), at: V(0, 0, 0), stale: true, skip: 0, ink: inset?.getContext('2d') };
  function drawSmall() {
    const name = OTHER[state.view]; const css = inset?.clientWidth ?? 0;
    if (!small.ink || !css || !name || !state.note) return;
    if ((state.move || ring.on || finger.u < 1) && quality.step > 0 && (small.skip = (small.skip + 1) % (quality.step + 1))) return; // 느린 기기에서는 움직이는 동안 띄엄띄엄 그린다
    const ratio = renderer.getPixelRatio(); const n = Math.round(css * Math.min(globalThis.devicePixelRatio || 1, 2)); const { width, height } = renderer.domElement;
    if (n > Math.min(width, height)) return;
    const { at, from: dir, w } = spot(name); let y = 0;
    if (state.move && state.view === 'right') { const A = spot(name, state.move.a); y = A.at[1] + (at[1] - A.at[1]) * shift(ease(state.move.u)); } // 왼손이 옮겨 가는 동안 따라간다
    small.at.set(at[0], y || at[1], at[2]).multiplyScalar(0.001);
    small.eye.position.copy(small.at).addScaledVector(away.set(...dir).normalize(), (w * 0.00092) / TAN); small.eye.lookAt(small.at);
    if (inset.width !== n) inset.width = inset.height = n;
    renderer.setViewport(0, 0, n / ratio, n / ratio); renderer.setScissor(0, 0, n / ratio, n / ratio); renderer.setScissorTest(true);
    paint(small.eye, small.at);
    small.ink.clearRect(0, 0, n, n); small.ink.drawImage(renderer.domElement, 0, height - n, n, n, 0, 0, n, n);
    renderer.setScissorTest(false); renderer.setViewport(0, 0, size.w, size.h);
    small.stale = false;
  }
  /** 제5~제6포지션의 엄지를 볼 때는 뒤로 지나가는 오른팔이 왼손 틈으로 비쳐 손이 두꺼워 보인다. 그 자리에서만 오른손을 뺀다 */
  const crowded = (name, at) => name === 'thumb' && /-p(5|5h|6)$/.test(at);
  function draw() {
    if (small.stale) drawSmall();
    const hide = state.shape && crowded(goal.view, placeOf(state.shape)); if (hide) { hands.R.root.visible = false; held.show(false); }
    paint(camera, controls.target);
    onFrame?.(camera, state, play);
    if (hide) { hands.R.root.visible = true; held.show(true); }
  }
  let frame = 0;
  let last = 0;
  let rest = 0;
  function loop(time) {
    frame = 0;
    const dt = (last ? Math.min(0.15, (time - last) / 1000) : 1 / 60) * (state.speed || 1);
    if (last && !still) { // 느린 기기에서는 단계를 낮춘다
      quality.slow += time - last; quality.count += 1;
      if (quality.count >= 24) { if (quality.slow / quality.count > 36 && quality.step < STEPS.length - 1) { quality.step += 1; for (const h of Object.values(hands)) { setShadowQuality(h.skin, STEPS[quality.step].shade); setShadowQuality(h.nail, STEPS[quality.step].shade); } setWoodQuality(kit.look, STEPS[quality.step].shade); for (const c of held.cloths) setShadowQuality(c, STEPS[quality.step].shade); } quality.slow = quality.count = 0; }
    }
    last = time;
    let busy = false;
    if (state.move) {
      state.move.u = Math.min(1, state.move.u + dt / state.move.time);
      advance(state.move.u);
      if (state.move.u >= 1) { const { c, d, quiet } = state.move; state.move = null; if (c !== d && !bowing()) { finger.lay('H', 'H', 1); setRight(d, d, 1, [levelOf(d), 0]); } if (!state.next && !quiet) pluck(); ahead(); }
      busy = true;
    }
    { // 검지와 울리는 줄. 다른 줄로 건너가는 동안에는 검지가 손을 따라간다
      const crossing = state.move && state.move.c !== state.move.d; const bent = !bowing() && !crossing && stepFinger(dt); const bowed = !state.move && stepBow(dt); const rung = stepRing(dt);
      if (bent) setRight(state.grip, state.grip, 1, [levelOf(state.grip), 0]);
      if (bent || bowed || rung) { drawStrings(); if (OTHER[state.view] === 'right') small.stale = true; busy = true; }
      if (state.next && !state.move && !busyHand()) { const { next } = state; state.next = null; setNote(next); }
    }
    if (state.fly) { stepFly(dt); controls.update(); busy = true; } else if (controls.update()) busy = true;
    useStep(quality.step, busy || quality.step === 0);
    draw();
    if (busy) { rest = 0; frame ||= requestAnimationFrame(loop); } else {
      last = 0; quality.slow = quality.count = 0;
      if (quality.step > 0 && !rest) rest = setTimeout(() => { rest = 0; if (!frame) { useStep(quality.step, false); draw(); } }, 160); // 멈추면 한 번 더 또렷하게
    }
  }
  function wake() { if (rest) { clearTimeout(rest); rest = 0; } if (!frame) frame = requestAnimationFrame(loop); }
  controls.addEventListener('change', wake);
  controls.addEventListener('start', () => { state.fly = null; goal.view = null; wake(); });

  function resize() {
    const box = canvas.parentElement.getBoundingClientRect();
    size.w = Math.max(1, box.width); size.h = Math.max(1, box.height);
    renderer.setSize(size.w, size.h, false);
    small.stale = true;
    camera.aspect = size.w / size.h;
    camera.setViewOffset(size.w, size.h, 0, (COVER - topOf(size.h)) / 2, size.w, size.h); // 단추 줄만큼 그림을 위로 올린다
    if (goal.view) { const f = frameFor(goal.view); if (state.fly) state.fly.b = f; else place(f); } // 자리를 옮기는 가운데 화면 크기가 바뀌면 새 크기에 맞는 자리로 간다
    wake();
  }
  const watcher = new ResizeObserver(resize);
  watcher.observe(canvas.parentElement);

  // 피부 셰이더를 받지 못하는 기기에서는 기본 재질로 그린다
  renderer.debug.onShaderError = () => {
    if (state.plain) return;
    state.plain = true;
    const plain = createPlainMaterials({ color, normal, surface, nailColor });
    for (const h of Object.values(hands)) for (const m of h.meshes) m.material = m.name === 'nail' ? plain.nail : plain.skin;
    kit.body.mesh.material = new THREE.MeshStandardMaterial({ color: 0xa8703a, roughness: 0.5 }); kit.strings.mesh.material = new THREE.MeshStandardMaterial({ color: 0xc8c8cc, metalness: 0.8, roughness: 0.35 });
    wake();
  };
  canvas.addEventListener('webglcontextrestored', wake);

  /** 쉬는 틈에 가까운 손 모양을 미리 계산해 둔다: 지금 자리, 오른손의 걸기, 같은 줄의 앞뒤 자리와 옆 줄의 같은 자리 */
  let chore = 0;
  function ahead() {
    if (!state.shape) return;
    const turn_ = (chore += 1); const here = placeOf(state.shape); const [s, p] = here.split('-'); const order = play.groups.flat(); const n = order.indexOf(p); const i = 'EADG'.indexOf(s);
    const beside = [`${s}-${order[n + 1]}`, `${s}-${order[n - 1]}`, `${'EADG'[i + 1]}-${p}`, `${'EADG'[i - 1]}-${p}`].filter(x => x in play.looks && loaded.has(play.groups.findIndex(g => g.includes(x.split('-')[1]))));
    const shapesAt = place => Object.keys(play.shapes).filter(x => placeOf(x) === place); const hooks = Object.keys(play.bends).sort((a, b) => (b[0] === state.grip) - (a[0] === state.grip));
    const todo = [() => dentOf('L', here), ...shapesAt(here).map(x => () => skinOf('L', x)), ...held.chores(state.grip), ...(bowing() ? [] : hooks).flatMap(k => [() => skinOf('R', k), () => dentOf('R', k), () => pluckOf(k)]), ...beside.flatMap(x => [() => dentOf('L', x), ...shapesAt(x).map(y => () => skinOf('L', y))])];
    const later = globalThis.requestIdleCallback ?? (f => setTimeout(f, 120));
    const one = () => { if (turn_ !== chore) return; if (state.move || state.fly || ring.on || arco.enter || !finger.rest) { setTimeout(() => later(one), 200); return; } const job = todo.shift(); if (!job) return; job(); later(one); };
    later(one);
  }

  /** 검사할 때만 쓴다: 한 손을 두 모양 사이 s(0..1) 자리에 놓는다. 오른손은 검지의 구간과 두 줄이 내려간 거리도 정할 수 있다 */
  function put(side, a, b, s, bend = ['H', 'H', 1], levels = [0, 0]) { if (side === 'L') return setLeft(a, b, s); finger.lay(...bend); hands.R.base = null; return setRight(a, b, s, levels); }

  function zoom(factor) {
    state.fly = null;
    const offset = camera.position.clone().sub(controls.target);
    offset.setLength(clamp(offset.length() * factor, controls.minDistance, controls.maxDistance));
    camera.position.copy(controls.target).add(offset);
    controls.update();
    wake();
  }
  function setCalm(value) { calm = value; }
  resize();
  return { state, renderer, camera, controls, scene, setNote, setView, setGhost, learnRest, draw, paint, crowded, wake, play, hands, world, body: kit.body, strings: kit.strings, timeTo, pluck, poke: advance, put, setHand, setSpot, arco, held, putBow, stepBow, bowing, bowView, finger, ring, drawStrings, kit, move, zoom, setCalm };
}
