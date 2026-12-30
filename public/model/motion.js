// 두 손의 움직임: 어느 운지에서 어느 운지로 가는 가운데의 자세, 살이 눌린 정도, 오른손 검지의 뜯기, 줄의 떨림을 계산한다. 그리는 일은 하지 않는다(3D 화면과 GLB 파일이 함께 쓴다).
// 왼손은 자리(줄 x 포지션)마다 '누른 모습'과 '든 모습'에서 손가락을 골라 모양을 만든다. 모양의 이름은 자리:번호(0 모두 듦, 1 = 1번, 2 = 1·2번, 3 = 4번까지)
import * as THREE from 'three';
import { registerUpper } from './upper.js';

export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const ease = t => t * t * (3 - 2 * t);
export const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'];
export const placeOf = shape => shape.slice(0, -2);
/** 줄과 눌린 살은 손가락이 떨어지면 바로 돌아오고, 손가락이 닿을 때 눌린다. t: 떼거나 누르는 동안의 0..1 */
const leave = t => 1 - ease(clamp(t / 0.55));
const arrive = t => ease(clamp((t - 0.45) / 0.55));
/** 왼손 엄지는 조금만 떨어지므로 눌린 살도 천천히 돌아온다 */
const loosen = t => 1 - ease(clamp((t - 0.3) / 0.7));
const UNIT = 1 / 3e4; // 손목 자리는 1/30 mm 단위의 정수로 적혀 있다
const ALL = [0, 1, 2, 3, 4];

/** 검지가 줄을 뜯는 차례: 걸기 H → 당기기 P → 놓기 S → 줄 위에서 쉬기 F → 넘어오기 O → H. 구간마다 걸리는 시간(초)과 빠르기 */
const LAP = { P: [0.17, ease], S: [0.05, t => t], F: [0.15, t => t * (2 - t)], O: [0.15, t => t * t], H: [0.14, t => t * (2 - t)] };
const TOUCH = { H: 1, P: 1, S: 0.5, F: 0, O: 0 }; // 그때 손끝이 줄에 눌린 정도
export const LEAD = LAP.P[0] + LAP.S[0]; // 당기기 시작해서 줄을 놓을 때까지(초)
export const RING = 2.3; // 줄을 놓은 뒤 이만큼 울리고 검지가 돌아온다(초)
export const SHAKE = 13; // 눈에 보이는 떨림의 빠르기(Hz). 실제 줄은 훨씬 빠르게 떤다
/** 울리는 줄이 t 초 뒤에 옆으로 벗어난 정도(-1..1) */
export const swing = t => Math.exp(-t / 0.5) * Math.cos(2 * Math.PI * SHAKE * t);

/** 오른손 검지. todo 에 적힌 구간을 차례로 지난다 */
export function createFinger() {
  return {
    a: 'H', b: 'H', u: 1, v: 1, todo: [],
    get rest() { return this.b === 'H' && this.u >= 1 && !this.todo.length; },
    /** 줄을 당기고 있거나 곧 당긴다 */
    get busy() { return this.b === 'P' || this.b === 'S' || this.todo.includes('P'); },
    lay(a, b, v) { this.a = a; this.b = b; this.u = this.v = v; this.todo = []; },
    /** 줄 위에 떠 있으면 돌아와 다시 건다 */
    back() { this.todo = this.b === 'F' ? ['O', 'H'] : this.b === 'O' ? ['H'] : []; },
    pluck() { this.back(); this.todo.push('P', 'S', 'F'); },
    /** dt 초만큼 나아간다. 돌려주는 값: 움직였는지, 방금 줄을 놓았는지(free), 방금 줄에 닿았는지(hook) */
    step(dt) {
      if (this.u >= 1) { if (!this.todo.length) return null; this.a = this.b; this.b = this.todo.shift(); this.u = 0; }
      const [time, pace] = LAP[this.b];
      this.u += dt / time; if (this.u > 1 - 1e-9) this.u = 1;
      this.v = pace(this.u);
      return { free: this.u >= 1 && this.b === 'S', hook: this.u >= 1 && this.b === 'H' };
    },
    /** 걸기(H)가 아닌 모습이 섞인 정도 */
    get parts() { return [[this.a, 1 - this.v], [this.b, this.v]].filter(([q, w]) => q !== 'H' && w > 0); },
    get touch() { return TOUCH[this.a] * (1 - this.v) + TOUCH[this.b] * this.v; },
    /** 줄을 옆으로 데려간 거리(mm) */
    pull({ pull, slip }) { return this.b === 'P' ? pull * this.v : this.b === 'S' && this.u < 1 ? pull + (slip - pull) * this.v : 0; },
  };
}

export function createMotion(play) {
  const UP = play.up; // 자리를 옮기는 길의 앞뒤 이만큼은 손가락을 떼고 누르는 때, 그 사이는 손을 옮기는 때
  const N = play.joints.length;
  const WIDTH = 7 + N * 4;
  const TURNS = FINGERS.map(f => play.joints.flatMap((name, j) => (name.startsWith(`${f}-finger-phalanx`) ? [j] : []))); // 손가락마다 굽히는 관절(엄지는 손바닥과 함께 움직인다)
  const poses = { L: {}, R: {} };
  registerUpper(play, poses.L);
  const shapes = Object.keys(play.shapes);
  const paths = {};
  /** 정수로 적은 자세 하나를 읽는다: 손목 자리와 방향, 관절마다 부모에 대한 회전 */
  const read = row => { const q = k => new THREE.Quaternion(row[k] / 32767, row[k + 1] / 32767, row[k + 2] / 32767, row[k + 3] / 32767).normalize(); return { p: new THREE.Vector3(row[0] * UNIT, row[1] * UNIT, row[2] * UNIT), r: q(3), q: Array.from({ length: N }, (_, j) => q(7 + j * 4)) }; };
  /** 자세 표를 읽는다. 칸마다 모든 자세의 값이 이어져 있다 */
  function learnPoses(table) { play.rows.forEach((name, r) => { const [side, place, pose] = name.split('|'); (poses[side][place] ??= {})[pose] = read(Array.from({ length: WIDTH }, (_, c) => table[c * play.rows.length + r])); }); }
  /** 오른손이 두 줄 사이를 건너가는 길. 칸마다 앞 자세와의 차이로 적혀 있다 */
  function learnPath(key, count, steps) { const row = new Int32Array(WIDTH); paths[key] = Array.from({ length: count }, (_, f) => { for (let k = 0; k < WIDTH; k += 1) row[k] += steps[k * count + f]; return read(row); }); }
  /** 왼손이 자리를 옮길 때 쓰는 격자(줄 x 포지션). 점마다 손가락을 든 모습이 하나씩 있다. 역시 앞 점과의 차이로 적혀 있다 */
  let grid = null;
  function learnGrid(steps) { const count = play.grid.rows.length * play.grid.cols.length; const row = new Int32Array(WIDTH); grid = Array.from({ length: count }, (_, f) => { for (let k = 0; k < WIDTH; k += 1) row[k] += steps[k * count + f]; return read(row); }); }

  const blank = () => ({ p: new THREE.Vector3(), r: new THREE.Quaternion(), q: Array.from({ length: N }, () => new THREE.Quaternion()) });
  const now = blank();
  /** 두 자세의 사이 */
  function between(a, b, t, out = now) {
    out.p.lerpVectors(a.p, b.p, t); out.r.slerpQuaternions(a.r, b.r, t);
    for (let k = 0; k < N; k += 1) out.q[k].slerpQuaternions(a.q[k], b.q[k], t);
    return out;
  }
  const STRINGS = 'EADG';
  const POSITIONS = play.groups.flat();
  /** 오름차순 목록에서 x 가 있는 칸과 그 안의 자리 */
  const cell = (list, x) => { let i = 0; while (i < list.length - 2 && list[i + 1] < x) i += 1; return [i, clamp((x - list[i]) / (list[i + 1] - list[i]))]; };
  const side1 = blank(); const side2 = blank();
  /** 자리 A 에서 B 로 옮겨 가는 가운데의 t: 격자 위를 곧게 지나며 둘레 네 점을 섞는다. 포지션은 너트에서 잰 거리로 고르게 지난다 */
  function roam(A, B, t) {
    // 엄지 포지션으로 넘어갈 때는 제7포지션까지 기존 경로를 따라간 뒤
    // 엄지를 지판 옆에서 위로 넘긴다. 반대 방향도 같은 길을 거꾸로 쓴다.
    const upperA = A.startsWith('G-ext'), upperB = B.startsWith('G-ext');
    if (upperA && upperB) return between(poses.L[A].off, poses.L[B].off, t);
    if (upperA || upperB) {
      const [low, high, u] = upperA ? [B, A, 1 - t] : [A, B, t];
      const edge = poses.L['G-p7'].off;
      const d1 = edge.p.distanceTo(poses.L[low].off.p);
      const d2 = edge.p.distanceTo(poses.L[high].off.p) + 0.045;
      const cut = d1 / (d1 + d2);
      if (u < cut) return roam(low, 'G-p7', u / cut);
      const v = (u - cut) / (1 - cut);
      const pose = between(edge, poses.L[high].off, v);
      pose.p.x -= 0.013 * Math.sin(Math.PI * v);
      pose.p.z += 0.015 * Math.sin(Math.PI * v);
      return pose;
    }
    const [[s0, p0], [s1, p1]] = [A, B].map(x => x.split('-')); const { rows, cols, at } = play.grid;
    const mm = at[POSITIONS.indexOf(p0)] * (1 - t) + at[POSITIONS.indexOf(p1)] * t; const [k, f] = cell(at, mm);
    const [i, u] = cell(rows, STRINGS.indexOf(s0) * (1 - t) + STRINGS.indexOf(s1) * t); const [j, v] = cell(cols, k + f); const w = cols.length;
    return between(between(grid[i * w + j], grid[i * w + j + 1], v, side1), between(grid[(i + 1) * w + j], grid[(i + 1) * w + j + 1], v, side2), u);
  }
  /** 그 자리에서 가장 많이 누른 모양 */
  const topOf = place => shapes.filter(x => placeOf(x) === place && !x.endsWith('h')).at(-1);
  const mixed = {};
  /** 왼손 모양의 자세: 든 모습에 누른 손가락의 관절만 바꿔 끼운다. 하모닉스(h)는 약지가 줄에 닿기만 한 모습이다 */
  function poseOf(shape) {
    if (mixed[shape]) return mixed[shape];
    const { P, U, H } = poses.L[placeOf(shape)]; const press = shape.endsWith('h') ? H : P;
    if (shape === topOf(placeOf(shape))) mixed[shape] = P;
    else { const q = U.q.slice(); for (const f of play.down[shape]) for (const j of TURNS[f]) q[j] = press.q[j]; mixed[shape] = { p: U.p, r: U.r, q }; }
    return mixed[shape];
  }
  /** 손이 옮겨 간 정도: 떼는 때와 누르는 때에는 멈춰 있다 */
  const shift = s => clamp((s - UP) / (1 - 2 * UP));
  /** 모양 shape 의 손가락 f 가 눌린 살의 이름. 닿지 않은 손가락은 null, 하모닉스로 닿은 약지는 자리 뒤에 ! 를 붙인다 */
  const fleshOf = (shape, f) => (!play.down[shape].includes(f) ? null : f && shape.endsWith('h') ? `${placeOf(shape)}!` : placeOf(shape));
  const force = name => (name.endsWith('!') ? 0.35 : 1); // 살짝 댄 손끝은 핏기가 조금만 가신다

  /**
   * 왼손이 모양 a 에서 b 로 가는 길의 s(0..1). 돌려주는 값
   * pose: 자세, mix: 피부를 섞을 두 모양과 정도, dents: [눌린 살의 이름, 손가락, 눌린 정도], tips: 손끝마다 눌린 정도, off/on: 앞뒤 운지의 줄이 눌린 정도
   */
  function left(a, b, s) {
    const A = placeOf(a); const B = placeOf(b); const tips = [0, 0, 0, 0, 0]; const dents = [];
    const add = (name, f, g) => { if (name && g > 0) { dents.push([name, f, g]); tips[f] = Math.max(tips[f], g * force(name)); } };
    if (a === b) { for (const f of ALL) add(fleshOf(a, f), f, 1); return { pose: poseOf(a), mix: [a, a, 1], dents, tips, off: leave(s), on: arrive(s) }; }
    if (A === B) { // 같은 자리: 손바닥과 엄지, 계속 누르는 손가락은 그대로 두고 바뀌는 손가락만 움직인다
      const off = leave(s); const on = arrive(s);
      for (const f of ALL) { const x = fleshOf(a, f); const y = fleshOf(b, f); if (x === y) add(x, f, 1); else { add(x, f, off); add(y, f, on); } }
      return { pose: between(poseOf(a), poseOf(b), s), mix: [a, b, s], dents, tips, off, on };
    }
    // 다른 자리: 손가락을 들고 엄지를 살짝 뗀 뒤, 줄을 따라 옮기고, 다시 누른다
    const from = s / UP; const to = (s - 1 + UP) / UP; const off = leave(from); const on = arrive(to);
    for (const f of ALL) { add(fleshOf(a, f), f, f ? off : loosen(from)); add(fleshOf(b, f), f, f ? on : loosen(1 - to)); }
    if (s < UP) return { pose: between(poseOf(a), poses.L[A].off, from), mix: [a, `${A}:0`, from], dents, tips, off, on };
    if (s > 1 - UP) return { pose: between(poses.L[B].off, poseOf(b), to), mix: [`${B}:0`, b, to], dents, tips, off, on };
    return { pose: roam(A, B, shift(s)), mix: [`${A}:0`, `${B}:0`, shift(s)], dents, tips, off, on };
  }

  // ── 오른손. 높은 자리를 짚으면 뜯는 곳의 줄이 낮아진다. 줄마다 높이가 다른 걸기를 두세 가지 두고, 줄이 내려간 거리(level, mm)에 맞춰 섞는다
  /** 그 높이의 걸기: [[걸기, 몫], ...] */
  function gripAt(string, level) {
    const list = play.grips[string];
    if (level <= list[0][1]) return [[list[0][0], 1]];
    for (let i = 1; i < list.length; i += 1) if (level <= list[i][1] + 1e-4) { const f = clamp((level - list[i - 1][1]) / (list[i][1] - list[i - 1][1])); return f < 1e-4 ? [[list[i - 1][0], 1]] : f > 1 - 1e-4 ? [[list[i][0], 1]] : [[list[i - 1][0], 1 - f], [list[i][0], f]]; }
    return [[list.at(-1)[0], 1]];
  }
  const hookPose = (grip, q, out) => { const [[a], b] = grip; return between(poses.R[a][q], poses.R[b ? b[0] : a][q], b ? b[1] : 0, out); };
  const tilt = new THREE.Quaternion(); const tiltA = new THREE.Quaternion(); const tiltB = new THREE.Quaternion();
  /** 검지 관절을 지금 구간의 모습으로 바꿔 끼운다. t: 그다음 자세(now)로 넘어간 정도 */
  function bend(grip, finger, t = 0) {
    const [[a], b] = grip; const w = b ? b[1] : 0; const [A, B] = [poses.R[a], poses.R[b ? b[0] : a]];
    for (const j of TURNS[1]) { tiltA.slerpQuaternions(A[finger.a].q[j], B[finger.a].q[j], w); tiltB.slerpQuaternions(A[finger.b].q[j], B[finger.b].q[j], w); tilt.slerpQuaternions(tiltA, tiltB, finger.v); now.q[j].copy(t ? tilt.slerp(now.q[j], t) : tilt); }
    return now;
  }
  const hook = blank(); const above = blank(); const other = blank();
  const turn = new THREE.Quaternion(); const none = new THREE.Quaternion(); const step = new THREE.Vector3();
  /** 길 위의 자세에, 그 줄의 높이에 맞춘 든 모습과 기준이 되는 든 모습의 차이를 w 만큼 더한다 */
  function adapt(string, grip, w) {
    if (!w || (grip.length === 1 && grip[0][0] === string)) return;
    const { R } = poses.R[string]; hookPose(grip, 'R', other);
    now.p.addScaledVector(step.subVectors(other.p, R.p), w);
    now.r.multiply(turn.copy(R.r).invert().multiply(other.r).slerp(none, 1 - w));
    for (let k = 0; k < N; k += 1) now.q[k].multiply(turn.copy(R.q[k]).invert().multiply(other.q[k]).slerp(none, 1 - w));
  }
  /** 오른손을 줄 c 에 건 모습에서 d 에 건 모습으로 가는 길의 s. levels: 두 줄이 내려간 거리. 돌려주는 값: skins 섞을 걸기와 몫, index 검지의 뜯는 모습이 남은 정도, thumb 엄지 살의 걸기와 눌린 정도 */
  function right(c, d, s, finger, [lc, ld] = [0, 0]) {
    const C = gripAt(c, lc);
    if (c === d) { hookPose(C, 'H', now); return { pose: bend(C, finger), skins: C, grip: C, index: 1, thumb: C, tip: finger.touch }; }
    const D = gripAt(d, ld); const from = s / UP; const to = (s - 1 + UP) / UP; const u = shift(s); const part = (list, w) => list.map(([k, x]) => [k, x * w]);
    const thumb = [...part(C, leave(from)), ...part(D, arrive(to))]; const tip = Math.max(leave(from) * finger.touch, arrive(to)); const skins = [...part(C, 1 - u), ...part(D, u)].filter(([, w]) => w > 0);
    if (s < UP) { between(hookPose(C, 'H', hook), hookPose(C, 'R', above), from); return { pose: bend(C, finger, from), skins, grip: C, index: 1 - from, thumb, tip }; }
    if (s > 1 - UP) return { pose: between(hookPose(D, 'R', above), hookPose(D, 'H', hook), to), skins, grip: D, index: 0, thumb, tip };
    const straight = paths[`R:${c}>${d}`]; const list = straight ?? paths[`R:${d}>${c}`]; const x = (straight ? u : 1 - u) * (list.length - 1); const i = Math.min(list.length - 2, Math.floor(x));
    between(list[i], list[i + 1], x - i); adapt(c, C, 1 - u); adapt(d, D, u);
    return { pose: now, skins, grip: D, index: 0, thumb, tip };
  }

  /** 개방현은 왼손이 하프·제1포지션에 있으면 그 자리에서 손가락만 든다. 다른 자리에서 올 때와 home 일 때는 그 줄의 하프포지션으로 간다 */
  const shapeFor = (note, at, home = false) => { const { place, k } = play.notes[note]; const here = at && placeOf(at); return k || home || !here || !/-(half|p1)$/.test(here) ? `${place}:${k}` : `${here}:0`; };
  /** 모양 a·줄 c 에서 모양 b·줄 d 까지 가는 데 걸리는 시간(초). 멀리 옮길수록 조금 더 걸린다 */
  function timeOf(a, b, c, d, rest) {
    const A = placeOf(a); const B = placeOf(b);
    const hand = a === b ? 0 : A === B ? 0.42 : 0.55 + 1.3 * poses.L[A].U.p.distanceTo(poses.L[B].U.p);
    return Math.max(hand, c === d ? (rest ? 0 : 0.3) : 0.62);
  }
  /** 줄을 놓을 때의 떨림 크기(mm): 꺾어 당긴 모양에서 첫 번째 떨림이 차지하는 몫. last: 떨리는 부분이 시작하는 곳(너트에서 mm) */
  function wide(string, last) { const long = -play.strings[string].b[1]; const p = (play.pluck.at - last) / (long - last); return (2 * play.pluck.slip * Math.sin(Math.PI * p)) / (Math.PI ** 2 * p * (1 - p)); }
  return { poses, paths, learnPoses, learnPath, learnGrid, poseOf, topOf, left, right, gripAt, shift, shapeFor, timeOf, wide };
}
