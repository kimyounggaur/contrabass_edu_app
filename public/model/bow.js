// 활 긋는 움직임: 활을 줄에 얹는 자리와 방향, 활에 붙은 오른손의 자세, 소매의 뼈를 계산한다. 그리는 일은 하지 않는다(3D 화면과 GLB 파일이 함께 쓴다).
// 활의 좌표: x = 프로그에서 활끝 쪽(0 은 은고리 앞끝, 여기부터 활털), y = 활털에서 활대 쪽, z = 손가락이 덮는 쪽. 손의 자세는 이 좌표로 적혀 있어 활과 함께 움직인다.
import * as THREE from 'three';
import { clamp } from './motion.js';

const UNIT = 1 / 3e4; // 자리는 1/30 mm 단위의 정수로 적혀 있다
const mix = (a, b, t) => a + (b - a) * t;
const RAD = Math.PI / 180;

/** head: 활 자료의 머리말, steps: 자세 표(앞줄과의 차이), joints: 관절 수, rest: 누르지 않은 줄의 두 끝(play.strings) */
export function createBowing(head, steps, joints, rest) {
  const { us, hair } = head;
  const WIDTH = 10 + joints * 4;
  const count = head.rows.length * us.length;
  const row = new Int32Array(WIDTH);
  /** 줄마다 활의 자리 아홉 곳의 자세: 손목 자리 p 와 방향 r, 관절의 회전 q, 어깨가 옮겨 간 거리 s */
  const poses = Array.from({ length: count }, (_, n) => {
    for (let k = 0; k < WIDTH; k += 1) row[k] += steps[k * count + n];
    const quat = k => new THREE.Quaternion(row[k] / 32767, row[k + 1] / 32767, row[k + 2] / 32767, row[k + 3] / 32767).normalize();
    const at = k => new THREE.Vector3(row[k] * UNIT, row[k + 1] * UNIT, row[k + 2] * UNIT);
    return { p: at(0), r: quat(3), q: Array.from({ length: joints }, (_x, j) => quat(7 + j * 4)), s: at(WIDTH - 3) };
  });
  const blank = () => ({ p: new THREE.Vector3(), r: new THREE.Quaternion(), q: Array.from({ length: joints }, () => new THREE.Quaternion()), s: new THREE.Vector3() });
  function between(a, b, t, out) {
    out.p.lerpVectors(a.p, b.p, t); out.r.slerpQuaternions(a.r, b.r, t); out.s.lerpVectors(a.s, b.s, t);
    for (let k = 0; k < joints; k += 1) out.q[k].slerpQuaternions(a.q[k], b.q[k], t);
    return out;
  }
  const side1 = blank(); const side2 = blank(); const now = blank();
  /** 줄 i 에서 활의 자리 u 의 자세 */
  function poseAt(i, u, out) { let j = 0; while (j < us.length - 2 && us[j + 1] < u) j += 1; return between(poses[i * us.length + j], poses[i * us.length + j + 1], clamp((u - us[j]) / (us[j + 1] - us[j])), out); }

  // ── 활을 줄에 얹기
  const strings = head.strings.map(s => ({ ...s, ...rest.find(x => x.name === s.name), a: new THREE.Vector3(...rest.find(x => x.name === s.name).a), b: new THREE.Vector3(...rest.find(x => x.name === s.name).b) }));
  for (const s of strings) s.along = s.a.clone().sub(s.b).normalize(); // 너트 쪽
  /** 누르지 않은 줄에서 너트로부터 s(mm) 되는 곳. 짚은 줄은 화면이 지금 모양으로 바꿔 준다 */
  const free = (name, s) => { const { a, b } = strings.find(x => x.name === name); const t = (s + a.y) / (a.y - b.y); return [mix(a.x, b.x, t), mix(a.z, b.z, t)]; };
  const X = new THREE.Vector3(); const Y = new THREE.Vector3(); const Z = new THREE.Vector3(); const up = new THREE.Vector3(); const along = new THREE.Vector3(); const top = new THREE.Vector3();
  const spots = [new THREE.Vector3(), new THREE.Vector3()]; const basis = new THREE.Matrix4();
  const MIDDLE = strings.reduce((n, s) => n + free(s.name, 918)[1], 0) / 4; // 줄 넷의 높이의 가운데
  const frame = { p: new THREE.Vector3(), q: new THREE.Quaternion(), u: 0, on: 0, pose: now, name: '' };
  /** 줄 번호 n 에서 활이 놓이는 방향 X, Y, Z 와 줄 위의 자리 s */
  function aim(n) {
    const i = Math.min(2, Math.floor(n)); const f = n - i; const A = strings[i]; const B = strings[i + 1];
    const angle = mix(A.angle, B.angle, f) * RAD; const tilt = mix(A.tilt, B.tilt, f) * RAD;
    along.lerpVectors(A.along, B.along, f).normalize();
    X.set(Math.cos(angle), 0, Math.sin(angle)); X.addScaledVector(along, -X.dot(along)).normalize(); up.crossVectors(X, along);
    Y.copy(up).multiplyScalar(Math.cos(tilt)).addScaledVector(along, Math.sin(tilt)); Z.crossVectors(X, Y);
    return { i, f, A, B, s: mix(A.s, B.s, f), tilt };
  }
  /** 줄 위의 점 (x, z)가 줄 넷의 한가운데에서 활을 따라 벗어난 거리(활털 길이를 1 로) */
  const aside = (x, z) => (x * X.x + (z - MIDDLE) * X.z) / hair.long;
  /**
   * 활을 놓는다. n: 줄 번호(0 E ~ 3 G, 소수는 줄을 건너가는 가운데), spot: 활의 자리(줄 넷의 한가운데에 놓인 활털의 자리 0..1. 줄을 건너도 활이 제자리에 있게 하는 값), lift: 줄에서 뜬 거리(mm)
   * 돌려주는 값: 활의 자리 p(m)와 방향 q, 그 줄에 닿은 활털의 자리 u, 닿은 줄 on, 손의 자세 pose
   */
  function place(n, spot, lift = 0, point = free) {
    const { i, f, A, B, s, tilt } = aim(n);
    // 두 줄 가운데 더 높은 줄에 얹힌다: 한가운데에서는 두 줄에 함께 닿는다
    [A, B].forEach((x, k) => { const [px, pz] = point(x.name, s); spots[k].set(px, -s, pz); });
    const high = spots.map((p, k) => p.dot(up) + [A, B][k].r); const k = f <= 0 ? 0 : f >= 1 ? 1 : high[1] > high[0] ? 1 : 0;
    const where = spots.map(p => spot + aside(p.x, p.z)); const u = where[k];
    top.copy(spots[k]).addScaledVector(up, [A, B][k].r - hair.sink + lift);
    const edge = -(mix(hair.h0, hair.h1, u) - 2.6) * clamp(Math.sin(tilt) / Math.sin(8 * RAD), -1, 1); // 눕힌 활은 활털의 한쪽 가장자리로 닿는다
    frame.p.copy(top).addScaledVector(X, -u * hair.long).addScaledVector(Z, -edge).multiplyScalar(0.001);
    frame.q.setFromRotationMatrix(basis.makeBasis(X, Y, Z));
    if (f <= 0) poseAt(i, where[0], now); else if (f >= 1) poseAt(i + 1, where[1], now); else between(poseAt(i, where[0], side1), poseAt(i + 1, where[1], side2), f, now);
    Object.assign(frame, { u, where, on: i + k, name: [A, B][k].name });
    return frame;
  }
  /** 줄 n 에서 활털의 자리 u 가 닿게 하는 spot */
  const spotOf = (n, u) => { const x = strings[n]; aim(n); return u - aside(...free(x.name, x.s)); };
  /** 지금 자리의 피부: 열쇠 자세의 이름과 몫. 활의 자리는 열쇠 셋 사이를, 줄은 두 줄 사이를 섞는다 */
  function skins(n, where) {
    const { keys, rows } = head; const list = [];
    const add = (i, u, w) => { if (w < 1e-3) return; let j = 0; while (j < keys.length - 2 && us[keys[j + 1]] < u) j += 1; const t = clamp((u - us[keys[j]]) / (us[keys[j + 1]] - us[keys[j]])); if (t < 1) list.push([rows[i] + keys[j], w * (1 - t)]); if (t > 0) list.push([rows[i] + keys[j + 1], w * t]); };
    const i = Math.min(2, Math.floor(n)); const f = n - i; add(i, where[0], 1 - f); add(i + 1, where[1], f);
    return list;
  }

  // ── 소매의 뼈: 손목과 함께 도는 끝(cuff), 팔꿈치까지(low), 절반만 굽는 가운데(elbow), 위팔(up)
  const hinge = new THREE.Vector3(...head.hinge); const LOWER = head.lower / 1000; const shoulderAt = new THREE.Vector3(...head.shoulder).multiplyScalar(0.001);
  const back = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(hinge, new THREE.Vector3(0, 1, 0), hinge.clone().cross(new THREE.Vector3(0, 1, 0)))).invert();
  const bones = { cuff: { p: new THREE.Vector3(), q: new THREE.Quaternion() }, low: { p: new THREE.Vector3(), q: new THREE.Quaternion() }, elbow: { p: new THREE.Vector3(), q: new THREE.Quaternion() }, up: { p: new THREE.Vector3(), q: new THREE.Quaternion() }, bend: 0 };
  const fore = new THREE.Vector3(); const upper = new THREE.Vector3(); const shoulder = new THREE.Vector3(); const H = new THREE.Vector3(); const W = new THREE.Vector3();
  const look = (y, out) => out.setFromRotationMatrix(basis.makeBasis(H, y, W.crossVectors(H, y))).multiply(back);
  /** wrist: 손목(m), turn: 아래팔 뼈의 방향, moved: 어깨가 옮겨 간 거리 */
  function arm(wrist, turn, moved) {
    fore.set(0, 1, 0).applyQuaternion(turn); shoulder.copy(shoulderAt).add(moved);
    bones.elbow.p.copy(wrist).addScaledVector(fore, -LOWER); bones.up.p.copy(bones.elbow.p); bones.cuff.p.copy(wrist); bones.low.p.copy(wrist);
    upper.subVectors(bones.elbow.p, shoulder).normalize(); H.crossVectors(fore, upper).normalize();
    bones.cuff.q.copy(turn); look(fore, bones.low.q); look(upper, bones.up.q); bones.elbow.q.slerpQuaternions(bones.low.q, bones.up.q, 0.5);
    bones.bend = Math.acos(clamp(fore.dot(upper), -1, 1)) / RAD / 90; // 1 = 직각으로 굽힘
    return bones;
  }
  return { head, strings, place, spotOf, skins, arm, frame, free };
}

/** 활을 한 번 긋는 데 걸리는 시간(초)과 긋는 구간: 교재처럼 가운데를 짧게 쓴다 */
export const STROKE = { time: 1.7, near: 0.22, far: 0.68 };
const RISE = 0.09; const FALL = 0.12; // 긋는 시간 가운데 빨라지는 몫과 느려지는 몫
/** 긋기 시작해서 t(0..1) 때까지 간 몫(0..1): 처음과 끝만 부드럽고 가운데는 빠르기가 고르다 */
export function travel(t) {
  const area = 1 - RISE / 2 - FALL / 2;
  if (t <= 0) return 0; if (t >= 1) return 1;
  if (t < RISE) return t * t / (2 * RISE) / area;
  if (t < 1 - FALL) return (t - RISE / 2) / area;
  return 1 - (1 - t) ** 2 / (2 * FALL) / area;
}
