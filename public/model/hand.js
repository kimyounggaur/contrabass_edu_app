// 손 한 벌: 편 손의 바탕 모양에 '구부림 보정'과 '살 눌림'을 더해, 고른 손 모양의 피부를 계산한다. (공용 손 v1)
// 길이는 미터. 왼손은 같은 손을 좌우로 뒤집어 쓰므로 여기서는 늘 오른손으로 계산한다.
import * as THREE from 'three';

const PARTS = ['skin', 'nail'];

/** 손 파일을 푼다. meshopt: 정점 압축을 푸는 도구 */
export function readHand(buffer, meshopt) {
  const size = new DataView(buffer).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, size)));
  const start = 4 + size;
  const bytes = name => new Uint8Array(buffer, start + head.at[name][0], head.at[name][1]);
  const unpack = (name, Type, mode = 'ATTRIBUTES') => {
    const [, , count, stride] = head.at[name];
    const out = new Uint8Array(count * stride);
    meshopt.decodeGltfBuffer(out, count, stride, bytes(name), mode, 'NONE');
    return new Type(out.buffer);
  };
  /** 정점 번호는 앞 번호와의 차이로 적혀 있다 */
  const runs = (name, counts) => {
    const packed = bytes(name);
    const steps = new Uint16Array(packed.slice().buffer);
    let at = 0;
    return counts.map(n => { const ids = new Uint16Array(n); let id = 0; for (let i = 0; i < n; i += 1) { id += steps[at + i]; ids[i] = id; } at += n; return ids; });
  };
  const layers = (ids, values, scales) => { let at = 0; return ids.map((i, k) => { const v = values.subarray(at * 4, (at + i.length) * 4); at += i.length; return { i, v, s: scales[k] }; }); };

  const parts = {};
  for (const name of PARTS) {
    const { n } = head.parts[name];
    const pos = unpack(`${name}_pos`, Uint16Array);
    const base = new Float32Array(n * 3);
    const weld = new Uint16Array(n); // 무늬 솔기에서 갈라진 점들을 한 점으로 본다
    const seen = new Map();
    for (let i = 0; i < n; i += 1) {
      for (let c = 0; c < 3; c += 1) base[i * 3 + c] = head.lo[c] + pos[i * 4 + c] * head.step;
      const key = (pos[i * 4] * 65536 + pos[i * 4 + 1]) * 65536 + pos[i * 4 + 2];
      if (!seen.has(key)) seen.set(key, seen.size);
      weld[i] = seen.get(key);
    }
    const uv = Float32Array.from(unpack(`${name}_uv`, Uint16Array), x => x / head.uv);
    const weight = Float32Array.from(unpack(`${name}_weight`, Uint16Array), x => x / head.weight);
    const finger = unpack(`${name}_finger`, Uint8Array);
    const bend = head.bend[name];
    parts[name] = {
      name, n, base, weld, welds: seen.size, uv, weight,
      joint: unpack(`${name}_joint`, Uint8Array),
      look: unpack(`${name}_skin`, Uint8Array),
      finger: Float32Array.from({ length: n }, (_, i) => finger[i * 4] / head.finger),
      index: Uint16Array.from(unpack(`${name}_index`, Uint32Array, 'TRIANGLES')),
      bend: layers(runs(`${name}_bend_i`, bend.n), unpack(`${name}_bend_v`, Int8Array), bend.s),
    };
  }
  return { parts, bones: head.bones, order: new Map(head.bend.used.map((id, at) => [id, at])) };
}

function add(to, { i, v, s }, w) {
  const f = s * w;
  for (let k = 0; k < i.length; k += 1) { const a = i[k] * 3; const b = k * 4; to[a] += v[b] * f; to[a + 1] += v[b + 1] * f; to[a + 2] += v[b + 2] * f; }
}

/** 한 손 모양의 피부: 굽힘 보정과 살 눌림(touches)까지 넣은 자리 P 와 방향 N. 둘 다 뼈대에 묶이기 전 좌표. only 를 주면 그 둘레만 계산한다 */
export function shapeSkin(data, poseMatrices, bendWeights, touches = [], only = null) {
  const out = {};
  for (const name of PARTS) {
    const part = data.parts[name];
    const P = part.base.slice();
    for (const [id, w] of bendWeights) add(P, part.bend[data.order.get(id)], w);
    if (name === 'skin') for (const t of touches) add(P, t, 1);
    out[name] = { P, N: directions(part, P, poseMatrices, only?.[name]) };
  }
  return out;
}

/** 뼈 몇 개에 묶인 점과 굽힘 보정 몇 가지가 옮기는 점(ids), 그 방향을 구하는 데 필요한 세모와 점 */
export function around(data, joints, bends = []) {
  const mine = new Set(joints);
  const out = {};
  for (const name of PARTS) {
    const { n, joint, weight, weld, welds, index } = data.parts[name];
    const near = new Uint8Array(welds);
    for (let i = 0; i < n; i += 1) for (let k = 0; k < 4; k += 1) if (weight[i * 4 + k] > 0 && mine.has(joint[i * 4 + k])) near[weld[i]] = 1;
    for (const b of bends) if (data.order.has(b)) for (const i of data.parts[name].bend[data.order.get(b)].i) near[weld[i]] = 1;
    const tris = []; const used = new Uint8Array(n);
    for (let t = 0; t < index.length; t += 3) if (near[weld[index[t]]] || near[weld[index[t + 1]]] || near[weld[index[t + 2]]]) { tris.push(t); used[index[t]] = used[index[t + 1]] = used[index[t + 2]] = 1; }
    const verts = []; const ids = [];
    for (let i = 0; i < n; i += 1) { if (used[i]) verts.push(i); if (near[weld[i]] && used[i]) ids.push(i); }
    out[name] = { tris: Uint32Array.from(tris), verts: Uint32Array.from(verts), ids: Uint32Array.from(ids) };
  }
  return out;
}

/** 구부린 모양에서 면의 방향을 구한 뒤, 뼈대가 다시 돌려놓을 수 있게 되돌린다 */
function directions({ n, joint, weight, weld, welds, index }, P, matrices, only) {
  const X = new Float32Array(n * 3);
  const A = new Float32Array(n * 9);
  const m = new Float32Array(12);
  const count = only ? only.verts.length : n;
  for (let j = 0; j < count; j += 1) {
    const i = only ? only.verts[j] : j;
    m.fill(0);
    for (let k = 0; k < 4; k += 1) {
      const w = weight[i * 4 + k];
      if (w === 0) continue;
      const at = joint[i * 4 + k] * 12;
      for (let e = 0; e < 12; e += 1) m[e] += w * matrices[at + e];
    }
    const x = P[i * 3]; const y = P[i * 3 + 1]; const z = P[i * 3 + 2];
    for (let r = 0; r < 3; r += 1) {
      X[i * 3 + r] = m[r * 4] * x + m[r * 4 + 1] * y + m[r * 4 + 2] * z + m[r * 4 + 3];
      A[i * 9 + r * 3] = m[r * 4]; A[i * 9 + r * 3 + 1] = m[r * 4 + 1]; A[i * 9 + r * 3 + 2] = m[r * 4 + 2];
    }
  }
  const sum = new Float32Array(welds * 3);
  const faces = only ? only.tris.length : index.length / 3;
  for (let f = 0; f < faces; f += 1) {
    const t = only ? only.tris[f] : f * 3;
    const a = index[t] * 3; const b = index[t + 1] * 3; const c = index[t + 2] * 3;
    const ux = X[b] - X[a]; const uy = X[b + 1] - X[a + 1]; const uz = X[b + 2] - X[a + 2];
    const vx = X[c] - X[a]; const vy = X[c + 1] - X[a + 1]; const vz = X[c + 2] - X[a + 2];
    const nx = (uy * vz - uz * vy) * 1e6; const ny = (uz * vx - ux * vz) * 1e6; const nz = (ux * vy - uy * vx) * 1e6;
    for (let k = 0; k < 3; k += 1) { const w = weld[index[t + k]] * 3; sum[w] += nx; sum[w + 1] += ny; sum[w + 2] += nz; }
  }
  const N = new Float32Array(n * 3);
  for (let j = 0; j < count; j += 1) {
    const i = only ? only.verts[j] : j;
    const w = weld[i] * 3; const x = sum[w]; const y = sum[w + 1]; const z = sum[w + 2]; const q = i * 9;
    const a = A[q]; const b = A[q + 1]; const c = A[q + 2]; const d = A[q + 3]; const e = A[q + 4]; const f = A[q + 5]; const g = A[q + 6]; const h = A[q + 7]; const k = A[q + 8];
    const nx = (e * k - f * h) * x + (c * h - b * k) * y + (b * f - c * e) * z;
    const ny = (f * g - d * k) * x + (a * k - c * g) * y + (c * d - a * f) * z;
    const nz = (d * h - e * g) * x + (b * g - a * h) * y + (a * e - b * d) * z;
    const l = 1 / (Math.hypot(nx, ny, nz) || 1);
    N[i * 3] = nx * l; N[i * 3 + 1] = ny * l; N[i * 3 + 2] = nz * l;
  }
  return N;
}

/** 뼈대와 그릴 메시 두 개(피부, 손톱). 자리와 방향은 움직일 때마다 새로 써넣는다 */
export function buildHandMeshes(data, materials) {
  const bones = data.bones.map(({ name, p, q }) => { const b = new THREE.Bone(); b.name = name; b.position.set(...p); b.quaternion.set(...q); return b; });
  data.bones.forEach(({ parent }, i) => { if (parent >= 0) bones[parent].add(bones[i]); });
  const top = bones[data.bones.findIndex(b => b.parent < 0)];
  top.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  const group = new THREE.Group();
  group.add(top);
  const meshes = PARTS.map(name => {
    const p = data.parts[name];
    const g = new THREE.BufferGeometry();
    const live = array => { const a = new THREE.BufferAttribute(array, 3); a.setUsage(THREE.DynamicDrawUsage); return a; };
    g.setIndex(new THREE.BufferAttribute(p.index, 1));
    g.setAttribute('position', live(p.base.slice()));
    g.setAttribute('normal', live(new Float32Array(p.n * 3)));
    g.setAttribute('uv', new THREE.BufferAttribute(p.uv, 2));
    g.setAttribute('aSkin', new THREE.BufferAttribute(p.look.slice(), 4, true)); // 첫 칸(트인 정도)은 자세마다 새로 쓴다
    g.setAttribute('aFinger', new THREE.BufferAttribute(p.finger, 1));
    g.setAttribute('skinIndex', new THREE.BufferAttribute(p.joint, 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(p.weight, 4));
    const mesh = new THREE.SkinnedMesh(g, materials[name]);
    mesh.name = name;
    mesh.frustumCulled = false;
    mesh.bind(skeleton, new THREE.Matrix4());
    group.add(mesh);
    return mesh;
  });
  return { group, bones, skeleton, meshes };
}
