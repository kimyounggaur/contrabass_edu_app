// 콘트라베이스 소리를 계산해 낸다(녹음을 쓰지 않는다). 브라우저와 Node 가 함께 쓴다.
// 줄: 뜯은 줄은 배음마다의 떨림을 더하고, 활로 켠 줄은 줄 위를 도는 꺾임이 브리지에 주는 톱니꼴 힘을 그린다.
// 몸통: 울림 모드 수백 개의 응답(bassbody.js)에 작은 방의 울림을 더해, 브리지에 걸리는 힘에 겹친다.
import { MODES } from './bassbody.js';

const TAU = 2 * Math.PI;
/** 줄 길이(m), 브리지에서 뜯는 자리까지(m) */
export const LENGTH = 1.05;
const PLUCK = 0.238;
/** 줄: 개방현의 높이, 장력(N), 굵은 줄의 배음이 높아지는 정도, 브리지에서 활이 닿는 자리(m) */
export const STRINGS = [
  { name: 'E', midi: 28, tension: 324, stiff: 1.2e-4, bow: 0.155 },
  { name: 'A', midi: 33, tension: 314, stiff: 8e-5, bow: 0.140 },
  { name: 'D', midi: 38, tension: 304, stiff: 5e-5, bow: 0.125 },
  { name: 'G', midi: 43, tension: 299, stiff: 4e-5, bow: 0.110 },
];
export const VERSION = '1.0.0';
export const hertz = midi => 440 * 2 ** ((midi - 69) / 12);

/** 소리의 성격을 정하는 값. 기준 녹음에 맞춰 정했다(source/make 의 도구) */
export const TONE = {
  // 줄의 떨림이 사라지는 빠르기(dB/초) = base + more·(1 − e^(−f/knee)),  짚은 줄은 여기에 f0·(touch + touchLine·kHz) 를 더한다(touchTop kHz 위로는 더 늘지 않는다)
  loss: { base: 2, more: 42, knee: 900, touch: 0.045, touchLine: 0.06, touchTop: 0.5 },
  // 뜯기: 손끝의 너비(m), 손끝이 무른 정도(이 높이 위의 배음이 약해진다, Hz 와 기울기), 빨리 사라지는 몫(개방현 fast, 짚은 줄 fastTouch; fastOver Hz 위에서는 fastHigh 배로 줄어든다)과 그 빠르기, 두 떨림의 높이 차이(Hz), 당기는 시간(초), 살갗 스치는 소리
  pluck: { width: 0.02, soft: 700, slope: 1, fast: 0.45, fastRate: 2, fastMore: 25, fastTouch: 0.78, fastTouchMore: 60, fastOver: 550, fastHigh: 0.6, beat: 0.25, beatCents: 1, lead: 0.012, noise: 0.02 },
  // 활: 꺾임이 둥글어지는 높이(Hz)와 기울기, 활이 닿은 자리의 골(깊이, 폭), 소리가 다 일어나는 시간(초 + 주기 수), 높은 배음이 먼저 일어나는 정도, 활을 멈추는 시간,
  //     멈춘 뒤 잦아드는 빠르기(dB/초를 더함), 마찰음(배음보다 몇 dB 아래, 한 옥타브 올라갈 때마다 더 내림, 줄에서 울리는 정도), 처음 무는 소리, 손의 흔들림(세기·밝기, 음높이), 활 방향에 따른 세기 차이
  bow: { top: 9000, round: 2200, roundSlope: 1, dip: 0.6, dipWide: 0.1, attack: 0.12, attackPeriods: 6, early: 0.45, fall: 0.12, ring: 36, hiss: 22, hissHigh: 19, hissMost: 58, hissRing: 0.8, bite: 1.5, sway: 0.06, shine: 0.6, drift: 0.00045, tilt: 0.05 },
  room: 1,
  // 크기: 목표(그대로 들을 때, 작은 스피커용), 활 소리를 뜯는 소리보다 얼마나 크게, 그대로 들을 때 작은 스피커를 따지는 몫
  level: { natural: 0.03, speaker: 0.0095, bow: 0.6, small: 0.25 },
};

const prng = seed => { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

// ───────── 푸리에 변환 ─────────
const TABLES = new Map();
function table(n) {
  let t = TABLES.get(n);
  if (!t) {
    const cos = new Float64Array(n / 2); const sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i += 1) { cos[i] = Math.cos(TAU * i / n); sin[i] = Math.sin(TAU * i / n); }
    const rev = new Uint32Array(n); const bits = Math.round(Math.log2(n));
    for (let i = 0; i < n; i += 1) { let r = 0; for (let b = 0; b < bits; b += 1) r |= ((i >>> b) & 1) << (bits - 1 - b); rev[i] = r >>> 0; }
    t = { cos, sin, rev }; TABLES.set(n, t);
  }
  return t;
}
export function fft(re, im, inverse = false) {
  const n = re.length; const { cos, sin, rev } = table(n);
  for (let i = 0; i < n; i += 1) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1; const step = n / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0, m = 0; k < half; k += 1, m += step) {
        const c = cos[m]; const s = inverse ? sin[m] : -sin[m]; const a = start + k; const b = a + half;
        const xr = re[b] * c - im[b] * s; const xi = re[b] * s + im[b] * c;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i += 1) { re[i] /= n; im[i] /= n; }
}
/** h 를 겹치는 함수를 만든다. 실수 신호 두 토막을 복소수 하나로 묶어 변환 횟수를 반으로 줄인다 */
function convolver(h) {
  const block = h.length; const n = 2 * block; const hr = new Float64Array(n); const hi = new Float64Array(n); hr.set(h); fft(hr, hi);
  const xr = new Float64Array(n); const xi = new Float64Array(n);
  return (x, length = x.length) => {
    const y = new Float64Array(length);
    for (let p = 0; p < x.length; p += 2 * block) {
      xr.fill(0); xi.fill(0);
      for (let i = 0; i < block && p + i < x.length; i += 1) xr[i] = x[p + i];
      for (let i = 0; i < block && p + block + i < x.length; i += 1) xi[i] = x[p + block + i];
      fft(xr, xi);
      for (let k = 0; k < n; k += 1) { const a = xr[k]; const b = xi[k]; xr[k] = a * hr[k] - b * hi[k]; xi[k] = a * hi[k] + b * hr[k]; }
      fft(xr, xi, true);
      for (let i = 0; i < n && p + i < length; i += 1) y[p + i] += xr[i];
      for (let i = 0; i < n && p + block + i < length; i += 1) y[p + block + i] += xi[i];
    }
    return y;
  };
}

// ───────── 몸통과 방 ─────────
/** 2차 거르개를 그 자리에서 건다. kind: 'high'(낮은 쪽을 자름) 또는 'shelf'(f 위를 gain dB 만큼 올림) */
function filter(h, rate, kind, f, gain = 0) {
  const w = TAU * f / rate; const c = Math.cos(w); const sn = Math.sin(w); let b0; let b1; let b2; let a0; let a1; let a2;
  if (kind === 'high') { const al = sn / (2 * Math.SQRT1_2); b0 = (1 + c) / 2; b1 = -(1 + c); b2 = b0; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
  else { const A = 10 ** (gain / 40); const al = sn / 2 * Math.SQRT2; const k = 2 * Math.sqrt(A) * al; b0 = A * (A + 1 + (A - 1) * c + k); b1 = -2 * A * (A - 1 + (A + 1) * c); b2 = A * (A + 1 + (A - 1) * c - k); a0 = A + 1 - (A - 1) * c + k; a1 = 2 * (A - 1 - (A + 1) * c); a2 = A + 1 - (A - 1) * c - k; }
  let x1 = 0; let x2 = 0; let y1 = 0; let y2 = 0;
  for (let i = 0; i < h.length; i += 1) { const x = h[i]; const y = (b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0; x2 = x1; x1 = x; y2 = y1; y1 = y; h[i] = y; }
}
const SIZE = 32768;
/** 브리지를 한 번 톡 쳤을 때 나는 소리. 모드마다 g·e^(−πft/Q)·cos(2πft) */
export function bodyResponse(rate, room = 1, modes = MODES, speaker = 0) {
  const n = SIZE; const h = new Float64Array(n);
  for (let m = 0; m < modes.length; m += 3) {
    const f = modes[m]; const q = modes[m + 1]; const g = modes[m + 2];
    if (f > 0.46 * rate) continue;
    const w = TAU * f / rate; const r = Math.exp(-Math.PI * f / (q * rate)); const c1 = 2 * r * Math.cos(w); const c2 = r * r;
    let a = g; let b = g * r * Math.cos(w); h[0] += a; h[1] += b;
    const end = Math.min(n, Math.ceil(-13.8 / Math.log(r)));
    for (let i = 2; i < end; i += 1) { const y = c1 * b - c2 * a; a = b; b = y; h[i] += y; }
  }
  if (room > 0) {
    // 작은 방: 가까운 벽에서 돌아오는 소리 여섯과, 0.55초에 걸쳐 사라지는 잔향
    const r = new Float64Array(n); r[0] = 1; const rnd = prng(20261227);
    for (const [ms, gain] of [[7.3, 0.12], [11.9, -0.1], [17.4, 0.09], [23.8, 0.07], [31.1, -0.06], [39.7, 0.05]]) r[Math.round(ms * rate / 1000)] += gain * room;
    let lp = 0; const from = Math.round(0.025 * rate); const k = Math.log(1000) / (0.55 * rate); const size = room * 0.02 * Math.sqrt(44100 / rate);
    for (let i = from; i < n; i += 1) { lp += 0.35 * (rnd() * 2 - 1 - lp); r[i] += size * lp * Math.exp(-k * (i - from)) * Math.min(1, (i - from) / (0.01 * rate)); }
    const wet = convolver(r)(h, n); h.set(wet);
  }
  filter(h, rate, 'high', 30);   // 30Hz 아래의 웅웅거림을 덜어 낸다
  // 작은 스피커용: 스피커가 내지 못하는 낮은 쪽을 덜고, 음을 알아듣게 해 주는 위쪽 배음을 올린다
  if (speaker > 0) { filter(h, rate, 'high', 30 + 60 * speaker); filter(h, rate, 'shelf', 600, 10 * speaker); }
  const fade = 2048; for (let i = 0; i < fade; i += 1) h[n - 1 - i] *= i / fade;
  return h;
}

/** 귀에 들리는 크기를 잴 때의 무게(방송 음량 기준 BS.1770 의 K 보정을 본뜬 것): 38Hz 아래를 덜고 1.5kHz 위를 4dB 올린다 */
const ear = f => 10 ** (0.2 * f * f / (f * f + 2.25e6)) * (f / 38) ** 2 / Math.sqrt(1 + (f / 38) ** 4);
/** 작은 스피커: 800Hz 아래가 한 옥타브에 12dB 씩 약해진다 */
const small = f => { const q = (f / 800) ** 2; return q / Math.sqrt(1 + q * q); };
/** x 의 from 부터 size 표본(2의 거듭제곱)이 귀에 들리는 크기. mix: 작은 스피커를 얼마나 따질지(0~1) */
export function loudness(x, rate, from, mix, size = SIZE) {
  const n = size; const re = new Float64Array(n); const im = new Float64Array(n);
  for (let i = 0; i < n && from + i < x.length; i += 1) re[i] = x[from + i] * (0.5 - 0.5 * Math.cos(TAU * i / n));
  fft(re, im); let sum = 0;
  for (let k = 1; k < n / 2; k += 1) { const f = k * rate / n; if (f > 12000) break; const w = ear(f) * small(f) ** mix; sum += (re[k] * re[k] + im[k] * im[k]) * w * w; }
  return Math.sqrt(sum) / n;   // 길이와 상관없이 같은 소리는 같은 값
}

/** 줄의 떨림이 사라지는 빠르기(dB/초). f0 를 주면 손가락으로 짚은 줄이다 */
const lossDb = (tone, f, f0) => { const l = tone.loss; return l.base + l.more * (1 - Math.exp(-f / l.knee)) + (f0 ? f0 * (l.touch + l.touchLine * Math.min(l.touchTop, f / 1000)) : 0); };

/** 음 하나를 정리한다: 어느 줄, 소리 나는 길이, 높이 */
function describe({ midi, semi = 0, free }) {
  const index = STRINGS.findIndex(s => s.midi === midi - semi);
  if (index < 0) throw new Error(`줄을 찾을 수 없다: ${midi}, ${semi}`);
  const string = STRINGS[index]; const open = hertz(string.midi);
  const touched = Boolean(free) && semi === 12;   // 줄 가운데를 살짝 댄 하모닉스
  const span = touched ? LENGTH : LENGTH * 2 ** (-semi / 12);
  return { index, string, open, touched, span, pressed: !touched && semi > 0, f0: hertz(midi), base: touched ? open : hertz(midi), step: touched ? 2 : 1 };
}

// ───────── 뜯기 ─────────
/** 뜯은 줄이 브리지에 주는 힘. 손끝이 줄을 당겼다 놓는 순간(lead 뒤)부터 배음들이 저마다의 빠르기로 사라진다 */
export function pluckForce(rate, note, seconds, tone = TONE) {
  const d = describe(note); const p = tone.pluck; const n = Math.round(rate * seconds); const out = new Float64Array(n); const lead = Math.round(rate * p.lead);
  // 높은 포지션에서 진동하는 줄이 짧아지면 브리지 쪽으로 옮겨 뜯는다.
  const beta = Math.min(PLUCK / d.span, 0.53); const stiff = d.string.stiff * (LENGTH / d.span) ** 2; const rnd = prng(977 + d.index * 131 + (note.semi ?? 0) * 7 + (d.touched ? 53 : 0));
  let still = 0; let most = 0; const top = Math.min(9000, 0.45 * rate); const share = d.pressed ? p.fastTouch : p.fast;   // 짚은 줄은 처음에 빨리 잦아드는 몫이 크다
  const list = [];
  for (let k = 1; ; k += 1) {
    const f = k * d.base * Math.sqrt((1 + stiff * k * k) / (1 + stiff * d.step * d.step));
    if (f > top) break;
    const u = k * Math.PI * p.width / (2 * d.span);
    const size = (Math.sin(k * Math.PI * beta) / k) * (Math.sin(u) / u) / Math.sqrt(1 + (f / p.soft) ** (2 * p.slope));
    still += size; if (Math.abs(size) > most) most = Math.abs(size);
    const quick = share * (p.fastHigh + (1 - p.fastHigh) / (1 + (f / p.fastOver) ** 2));   // 몸통이 줄의 힘을 빨리 받아 가는 것은 낮은 배음에서 더 크다
    const muted = d.touched && k % 2 === 1;   // 하모닉스: 손가락이 닿은 곳이 움직여야 하는 떨림은 바로 죽는다
    const slow = muted ? 500 : lossDb(tone, f, d.pressed ? d.f0 : 0);
    // 줄은 두 방향으로 떨고 둘의 높이가 아주 조금 다르다. 오래 남는 쪽의 높이를 그만큼(많아야 beat Hz, beatCents 센트) 옮긴다
    const off = (rnd() * 2 - 1) * Math.min(p.beat, f * p.beatCents * 5.78e-4);
    if (muted) list.push([f, size, slow]); else list.push([f, size * quick, slow * p.fastRate + (d.pressed ? p.fastTouchMore : p.fastMore)], [f + off, size * (1 - quick), slow]);
  }
  const floor = 3e-6 * most;   // 가장 센 배음보다 110dB 작아지면 그만 그린다
  for (const [f, amp, db] of list) {
    const w = TAU * f / rate; const c = 2 * Math.cos(w); const decay = Math.exp(-db / 8.686 / rate);
    let a = Math.cos(w); let b = 1; let g = amp;
    for (let i = lead; i < n; i += 1) { if (g < floor && g > -floor) break; out[i] += b * g; const next = c * b - a; a = b; b = next; g *= decay; }
  }
  // 놓기 전: 손끝이 줄을 당기는 동안 힘이 천천히 커진다. 살갗이 줄을 스치는 아주 옅은 소리를 섞고, 줄이 손끝을 떠난 바로 뒤까지 짧게 잇는다
  let low = 0; let lower = 0; const after = Math.min(n, lead + Math.round(0.09 * rate)); const fade = Math.exp(-1 / (0.018 * rate)); let g = 1;
  for (let i = 0; i < after; i += 1) {
    low += 0.2 * (rnd() * 2 - 1 - low); lower += 0.03 * (low - lower); const rub = p.noise * (low - lower) * 8 * still;
    if (i < lead) { const t = i / lead; out[i] = still * (0.5 - 0.5 * Math.cos(Math.PI * t)) + rub * t; } else { out[i] += rub * g; g *= fade; }
  }
  return { force: out, lead, f0: d.f0 };
}

// ───────── 활 ─────────
/** 활로 켠 줄이 브리지에 주는 힘. 고르게 켠 줄에서는 꺾임 하나가 줄 위를 돌고(헬름홀츠 떨림), 브리지에는 톱니꼴 힘이 걸린다.
 *  그 톱니를 배음 묶음 여섯으로 나눠 그리고, 묶음마다 일어나고 사라지는 빠르기를 달리한다. 활털이 미끄러질 때의 마찰음은 줄을 한 바퀴씩 돌며 울리게 해서 더한다 */
export function bowForce(rate, note, { seconds = 1.7, up = false, tail = 0.7, tone = TONE } = {}) {
  const d = describe(note); const b = tone.bow; const span = d.touched ? LENGTH / 2 : d.span; const f0 = d.f0; const beta = Math.min(d.string.bow / span, 0.32); const n = Math.round(rate * (seconds + tail)); const out = new Float64Array(n);
  const rnd = prng(4211 + d.index * 173 + (note.semi ?? 0) * 11 + (up ? 5 : 0) + (d.touched ? 59 : 0)); const count = Math.max(1, Math.floor(Math.min(b.top, 0.45 * rate) / f0));
  // 배음마다의 세기: 톱니(1/k), 꺾임이 둥글어진 만큼의 깎임, 활이 닿은 자리에 마디가 오는 배음의 골
  const EDGE = [1, 2, 3, 5, 9, 17, 1e9]; const bands = EDGE.length - 1; let size = 4; while (size < 16 * count) size *= 2; size = Math.max(256, size);
  const tables = []; const rises = []; const fades = []; let power = 0; const attack = b.attack + b.attackPeriods / f0;
  for (let g = 0; g < bands; g += 1) {
    const re = new Float64Array(size); const im = new Float64Array(size); let weight = 0; let loss = 0; let quick = 0;
    for (let k = EDGE[g]; k < EDGE[g + 1] && k <= count; k += 1) {
      const f = k * f0; const near = Math.abs(k * beta - Math.round(k * beta)); const amp = (1 - b.dip * Math.exp(-((near / b.dipWide) ** 2))) / k / Math.sqrt(1 + (f / b.round) ** (2 * b.roundSlope));
      im[k] = -size * amp; power += amp * amp / 2; weight += amp * amp; loss += amp * amp * (lossDb(tone, f, d.pressed ? f0 : 0) + b.ring); quick += amp * amp * (b.early + (1 - b.early) / Math.sqrt(k));
    }
    fft(re, im, true); tables.push(re); fades.push(weight ? loss / weight : 60); rises.push(attack * (weight ? quick / weight : b.early));
  }
  // 손의 흔들림: 활의 속도(세기)와 누르는 힘(밝기), 음높이가 아주 조금씩 움직인다
  const ph = Array.from({ length: 9 }, () => rnd() * TAU); const sign = up ? -1 : 1; const end = seconds; const step = f0 / rate; let phase = 0;
  // 마찰음: 미끄러지는 동안에 센 잡음을 줄의 한 바퀴 길이로 되먹여, 줄의 배음 둘레에서 울리게 한다
  const turn = Math.max(2, Math.round(rate / f0)); const loop = new Float64Array(turn + 1); let at = 0; const hiss = Math.sqrt(2 * power) * 10 ** (-Math.min(b.hissMost, b.hiss + b.hissHigh * Math.log2(f0 / 41.2)) / 20) * Math.sqrt(rate / 44100); let lp = 0;
  const level = new Float64Array(bands); const fall = new Float64Array(bands); for (let g = 0; g < bands; g += 1) fall[g] = Math.exp(-fades[g] / 8.686 / rate);
  for (let i = 0; i < n; i += 1) {
    const t = i / rate;
    const sway = b.sway * (Math.sin(TAU * 1.3 * t + ph[0]) + 0.7 * Math.sin(TAU * 2.9 * t + ph[1]) + 0.5 * Math.sin(TAU * 4.3 * t + ph[2]));
    const lean = b.sway * (Math.sin(TAU * 1.7 * t + ph[3]) + 0.7 * Math.sin(TAU * 3.3 * t + ph[4]) + 0.5 * Math.sin(TAU * 5.9 * t + ph[5]));
    const drift = b.drift * (Math.sin(TAU * 0.9 * t + ph[6]) + 0.6 * Math.sin(TAU * 2.1 * t + ph[7]) + 0.4 * Math.sin(TAU * 4.7 * t + ph[8]));
    const slope = 1 + (up ? 1 : -1) * b.tilt * (2 * Math.min(1, t / end) - 1);   // 내림활은 프로그 쪽에서 조금 세게 시작하고, 올림활은 끝으로 갈수록 세진다
    const off = t >= end ? 0 : t > end - b.fall ? 0.5 - 0.5 * Math.cos(Math.PI * (end - t) / b.fall) : 1;
    const x = phase * size; const j = x | 0; const fr = x - j; const j1 = j + 1 === size ? 0 : j + 1; let y = 0; let speed = 0;
    for (let g = 0; g < bands; g += 1) {
      // 활이 줄을 끄는 동안에는 활의 속도를 따라 일어나고, 활이 멈춘 뒤에는 줄이 혼자 울리다 잦아든다
      const q = t / rises[g]; const on = q >= 1 ? 1 : 0.5 - 0.5 * Math.cos(Math.PI * q); const want = on * off * slope * (1 + sway) * (1 + lean * b.shine * (g - 2));
      const have = level[g] * fall[g]; level[g] = want > have ? want : have; const tb = tables[g]; y += level[g] * (tb[j] + fr * (tb[j1] - tb[j])); if (g === 3) speed = on * off;
    }
    // 잡음은 꺾임이 지나가는 때(톱니가 뛰는 때) 둘레에 몰린다. 처음 줄을 물 때에는 더 거칠다
    const dist = phase < 0.5 ? phase : 1 - phase; const pulse = 0.2 + 0.8 * Math.exp(-((dist / (0.6 * beta + 0.02)) ** 2)); const q = t / attack; const bite = q < 1.2 ? b.bite * Math.sin(Math.PI * Math.min(1, q / 1.2)) ** 2 * (1 - q / 1.2) * 2.6 : 0;
    lp += 0.5 * (rnd() * 2 - 1 - lp); const back = at + 1 > turn ? 0 : at + 1; const echo = 0.5 * (loop[at] + loop[back]); const noise = lp * hiss * pulse * (speed + bite) + b.hissRing * echo; loop[at] = noise; at = back;
    out[i] = sign * y + noise;
    phase += step * (1 + drift); if (phase >= 1) phase -= 1;
  }
  return { force: out, f0, lead: 0, rise: attack };
}

// ───────── 엔진 ─────────
export function createSynth({ rate = 44100, tone = TONE, modes = MODES, speaker = 0 } = {}) {
  let apply = null; const body = () => (apply ??= convolver(bodyResponse(rate, tone.room, modes, speaker))); const mix = speaker > 0 ? tone.level.small + (1 - tone.level.small) * speaker : tone.level.small; const target = tone.level.natural * (tone.level.speaker / tone.level.natural) ** speaker;
  const span = seconds => 2 ** Math.round(Math.log2(seconds * rate));   // 크기를 재는 길이: 표본화 빠르기가 달라도 같은 시간
  const finish = (y, from, target, size) => {
    const loud = loudness(y, rate, from, mix, size); const gain = target / (loud + 1e-12); const out = new Float32Array(y.length); let top = 0;
    for (let i = 0; i < y.length; i += 1) { const v = y[i] * gain; out[i] = v; if (v > top) top = v; else if (-v > top) top = -v; }
    if (top > 0.95) { const k = 0.95 / top; for (let i = 0; i < out.length; i += 1) out[i] *= k; }
    return out;
  };
  return {
    rate, speaker,
    /** 미리 몸통의 울림을 계산해 둔다(처음 한 번, 0.1초쯤) */
    warm() { body(); },
    /** 뜯는 소리. 돌려주는 파형의 lead(초) 뒤가 줄을 놓는 순간이다 */
    pluck(note, { seconds = note.free ? 4.6 : 3.4 } = {}) {
      const { force, lead } = pluckForce(rate, note, seconds, tone); const y = body()(force, force.length);
      const fall = Math.round(rate * 0.3); for (let i = 0; i < fall; i += 1) y[y.length - 1 - i] *= i / fall;
      const wave = finish(y, lead, target, span(0.186)); return { wave, lead: lead / rate, rate };
    },
    /** 활로 켜는 소리. seconds: 긋는 시간, up: 올림활 */
    bow(note, { seconds = 1.7, up = false, tail = 0.7 } = {}) {
      const { force, rise } = bowForce(rate, note, { seconds, up, tail, tone }); const y = body()(force, force.length);
      const fall = Math.round(rate * 0.08); for (let i = 0; i < fall; i += 1) y[y.length - 1 - i] *= i / fall;
      const wave = finish(y, Math.round(rate * Math.min(seconds * 0.45, rise + 0.25)), target * tone.level.bow, span(0.743)); return { wave, lead: 0, rate };
    },
  };
}
