// 박자(beat.js), 소리(tones.js), 두 손(pilot.js)을 화면 없이 돌려 본다. npm test로 다른 검사와 함께 돈다.
// 시계는 손으로 흘리고, 소리판은 맡긴 때만 적고, 3D는 엔진(public/model/stage.js)의 차례를 흉내 낸 작은 것을 쓴다. 소리를 듣거나 화면을 보는 검사는 아니다
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { notes } from '../src/notes.js'
import { SONGS, SONG_NOTES } from '../src/songs.js'
import { SPEEDS, GUIDE, readSong, hardSpots, playPlan, strokeAt, secondsPerBeat } from '../src/score.js'
import { makeTones, jobOf, BOW_EARLY, BOW_MIN } from '../src/tones.js'
import { makeBeat, AHEAD } from '../src/beat.js'
import { makePilot, LAP } from '../src/pilot.js'
import { renderVoice } from '../src/audio/voice.js'

/* 엔진의 검지는 진짜 코드를 떼어 쓴다 */
const motion = readFileSync('public/model/motion.js', 'utf8')
const engine = new Function(motion.slice(motion.indexOf('export const clamp'), motion.indexOf('export function createMotion')).replaceAll('export ', '') + '\nreturn { LAP, createFinger, RING }')()

/* 흉내 시계. busy(몇째)는 화면을 그리느라 타이머가 늦는 때(ms) */
let T = 0, ids = 0, jobs = [], turns = 0, busy = () => 0
const real = { setTimeout, setInterval, clearTimeout, clearInterval, now: performance.now }
const add = (f, ms, every = 0) => { jobs.push({ id: ++ids, at: T + (ms || 0), f, every }); return ids }
const del = id => { jobs = jobs.filter(j => j.id !== id) }
const settle = async () => { for (let i = 0; i < 12; i++) await null }
async function flow(ms) {
  const end = T + ms
  await settle()
  for (;;) {
    const j = jobs.sort((a, b) => a.at - b.at || a.id - b.id)[0]
    if (!j || j.at > end) break
    T = Math.max(T, j.at) + busy(turns++)
    if (j.every) j.at = T + j.every
    else del(j.id)
    j.f()
    await settle()
  }
  T = Math.max(T, end)
}

/* 흉내 소리판 */
let log = [], stuck = false, frozen = 0
class Board {
  state = 'running'
  outputLatency = 0.03
  get currentTime() { return stuck ? frozen : T / 1000 }
  createGain() {
    const set = [], gain = { set, cut: null, setValueAtTime: (v, t) => set.push([v, t]), linearRampToValueAtTime: (v, t) => set.push([v, t]), exponentialRampToValueAtTime() {}, setTargetAtTime: (v, t) => { gain.cut = t }, cancelScheduledValues() {} }
    return { gain, connect: d => d, disconnect() {} }
  }
  createBuffer(c, n) { return { length: n, copyToChannel() {} } }
  #source(kind) {
    const s = { kind, frequency: {}, stops: [], disconnect() {}, connect: g => { s.out = g; return g }, start: t => { s.t = t; s.booked = this.currentTime; log.push(s) }, stop: t => s.stops.push(t) }
    return s
  }
  createBufferSource() { return this.#source('tone') }
  createOscillator() { return this.#source('click') }
}
function board(alive = true) {
  const sound = { speaker: 0, pending: null, master: {}, context: null, unlock: () => true, compute: async job => ({ wave: new Float32Array(8), rate: 8, lead: job.seconds ? 0 : 0.012 }) }
  sound.context = new Board()
  if (!alive) sound.context.state = 'suspended'
  return sound
}

/* 흉내 3D: stage.js의 loop()와 같은 차례로 왼손의 이동, 검지, 활을 움직인다 */
function stageOf(bowed, frame) {
  const finger = engine.createFinger(), state = { note: 'D-p1-4', shape: 'D-p1:3', grip: 'D', right: bowed ? 'fr' : 'pluck', view: 'left', move: null, next: null, fly: null, plucked: null, speed: 1 }
  const arco = { n: 2, spot: 0.3, way: 1, stroke: null, goal: null, lift: 0 }, ring = { on: false, quiet: false, t: 0 }, hits = [], comes = [], bows = []
  let last = 0
  const release = () => { state.plucked = T; Object.assign(ring, { on: true, quiet: false, t: 0 }); hits.push({ id: state.note, t: T }) }
  const stage = {
    state, finger, arco, ring, hits, comes, bows,
    held: { kit: { bowing: { spotOf: (n, u) => u, place: () => ({ p: { clone: () => ({}) } }) } } },
    bowing: () => bowed, putBow() {}, poke(u) { state.move.u = u }, timeTo: () => 0.6, wake() {},
    setSpot(u) { arco.spot = u },
    pluck() { state.plucked = null; if (bowed) { arco.stroke = {}; release() } else finger.pluck() },
    setNote(id, { instant = false, quiet = false } = {}) {
      const from = state.grip, to = notes[id].str
      Object.assign(state, { note: id, grip: to, shape: `${to}-p1:${notes[id].finger}`, plucked: null })
      if (instant) { finger.lay('H', 'H', 1); state.move = null; return }
      assert.equal(state.move, null, '앞 움직임이 끝나기 전에 떠남')
      state.move = { c: from, d: to, u: 0, time: from === to ? 0.42 : 0.62, quiet }
      if (from === to && !bowed) finger.back()
      else finger.todo = []
    },
    loop() {
      const dt = Math.min(0.15, (T - last) / 1000) * state.speed
      last = T
      const { move } = state
      if (move) {
        move.u = Math.min(1, move.u + dt / move.time)
        if (move.u >= 1) { state.move = null; comes.push(T); if (move.c !== move.d && !bowed) finger.lay('H', 'H', 1); if (!move.quiet) stage.pluck() }
      }
      if (!bowed && !(state.move && state.move.c !== state.move.d)) {
        const got = finger.step(dt)
        if (got?.free) release()
      }
      if (ring.on) { ring.t += dt; if (!bowed && ring.t > engine.RING && finger.b === 'F' && finger.u >= 1 && !finger.todo.length) finger.todo = ['O', 'H'] }
      stage.pilot?.frame()
      for (const h of hits.slice(-2)) h.way ??= arco.way // 활의 방향은 긋기 시작한 뒤에 정해진다
      bows.push([T, arco.spot])
      add(stage.loop, frame())
    },
  }
  return stage
}

/** 한 벌을 차린다. frame: 화면을 한 번 그리는 틈(ms) */
function setup({ bowed = false, frame = () => 1000 / 60, alive = true, show = true } = {}) {
  log = []; jobs = []; stuck = false
  const stage = show ? stageOf(bowed, frame) : null
  const viewer = { stage, show() {} }, pilot = makePilot({ viewer, bowed: () => bowed, calm: () => false })
  const beat = makeBeat({ tones: makeTones(board(alive)), hand: pilot })
  if (stage) { stage.pilot = pilot; stage.loop() }
  return { stage, pilot, beat }
}
/** 계획을 돌려 음이 난 순간, 예비 박, 끝을 적는다 */
async function play(kit, plan, options, ms = 1e9) {
  const got = { notes: [], counts: [], lits: [], end: false, stuck: false }
  if (kit.stage) { kit.pilot.stand(plan.list[0].id, plan.base % 2 === 1); await flow(900); kit.stage.hits.length = kit.stage.comes.length = 0 }
  log = []
  kit.beat.start(plan, { ...options, onNote: (q, next) => got.notes.push([q, next, T]), onCount: n => got.counts.push(n), onLit: n => got.lits.push(n), onEnd: missed => { got.end = true; got.missed = missed }, onStuck: () => { got.stuck = true } })
  for (let t = 0; t < ms && kit.beat.on; t += 50) await flow(50)
  return { ...got, tones: log.filter(s => s.kind === 'tone'), clicks: log.filter(s => s.kind === 'click') }
}
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e
const early = bowed => (bowed ? BOW_EARLY : 0.012)
const songs = SONGS.map(s => ({ ...s, read: readSong(s) }))
/** 시계를 바꿔 끼우고 검사한 뒤 되돌린다 */
const timed = (name, run) => test(name, async () => {
  Object.assign(globalThis, { setTimeout: add, setInterval: (f, ms) => add(f, ms, ms), clearTimeout: del, clearInterval: del })
  Object.defineProperty(performance, 'now', { value: () => T, configurable: true, writable: true })
  busy = () => 0
  try { await run() } finally {
    Object.assign(globalThis, { setTimeout: real.setTimeout, setInterval: real.setInterval, clearTimeout: real.clearTimeout, clearInterval: real.clearInterval })
    Object.defineProperty(performance, 'now', { value: real.now, configurable: true, writable: true })
  }
})

test('검지의 구간마다 걸리는 때가 3D 엔진과 같다', () => {
  for (const [k, [time]] of Object.entries(engine.LAP)) assert.equal(LAP[k], time, k)
})

timed('소리: 모든 음이 박에 정확히 맡겨지고, 화면이 바빠도 밀리지 않는다', async () => {
  for (const bowed of [false, true]) for (const s of songs) for (const v of SPEEDS) for (const [how, f] of [['한가함', () => 0], ['바쁨', k => [20, 90, 140, 30, 160][k % 5]]]) {
    busy = f
    const beat = secondsPerBeat(s.bpm, v), plan = playPlan(s.read), kit = setup({ bowed, show: false }), where = `${s.title} ${v * 100}% ${how} ${bowed ? '활' : '뜯기'}`
    const r = await play(kit, plan, { beat, bowed, count: s.beats, loud: GUIDE })
    assert.ok(r.end && !r.missed, where + ': 끝나지 않음')
    assert.equal(r.tones.length, plan.list.length, where + ': 음의 수')
    const t0 = r.tones[0].t + early(bowed)
    r.tones.forEach((h, k) => {
      assert.ok(near(h.t + early(bowed), t0 + plan.list[k].at * beat), `${where}: ${k + 1}째 음이 박에서 어긋남`)
      assert.ok(h.t >= h.booked, `${where}: ${k + 1}째 음을 늦게 맡김`)
      assert.equal(h.out.gain.set[0][0], GUIDE)
    })
    assert.equal(r.clicks.length, s.beats)
    r.clicks.forEach((c, k) => assert.ok(near(c.t, t0 - (s.beats - k) * beat), where + ': 딱 소리'))
    assert.deepEqual(r.counts, [...Array(s.beats).keys()].map(k => k + 1).concat(0), where + ': 예비 박의 수')
    assert.deepEqual(r.notes.map(([q]) => q.index), plan.list.map(q => q.index), where + ': 알리는 차례')
    assert.equal(r.notes.at(-1)[1], null)
  }
})

timed('두 손: 뜯는 검지가 줄을 놓는 때와 활이 방향을 바꾸는 때가 소리와 맞고, 활은 번갈아 간다', async () => {
  for (const bowed of [false, true]) for (const s of songs) for (const v of SPEEDS) for (const [how, frame, most] of [['1초에 60번', () => 1000 / 60, 0.03], ['1초에 17번', () => 60, 0.075]]) {
    const beat = secondsPerBeat(s.bpm, v), plan = playPlan(s.read), kit = setup({ bowed, frame }), where = `${s.title} ${v * 100}% ${how} ${bowed ? '활' : '뜯기'}`
    const r = await play(kit, plan, { beat, bowed }), { hits, comes } = kit.stage
    assert.equal(hits.length, plan.list.length, where + ': 동작의 수')
    r.tones.forEach((h, k) => {
      const heard = h.t + early(bowed) + 0.03, off = hits[k].t / 1000 - heard
      assert.equal(hits[k].id, plan.list[k].id)
      assert.ok(Math.abs(off) <= most, `${where}: ${k + 1}째 음의 오른손이 ${off.toFixed(3)}초 어긋남`)
      if (bowed) assert.equal(hits[k].way, k % 2 ? -1 : 1, `${where}: ${k + 1}째 음의 활 방향`)
    })
    const turns = plan.list.map((q, k) => k).filter(k => k && plan.list[k].id !== plan.list[k - 1].id)
    assert.equal(comes.length, turns.length)
    comes.forEach((t, i) => { const off = t / 1000 - (r.tones[turns[i]].t + early(bowed) + 0.03); assert.ok(off <= most && off > -0.35, `${where}: 왼손이 ${off.toFixed(3)}초에 다 짚음`) })
  }
})

timed('활: 소리가 나는 동안 멎지 않는다', async () => {
  const s = songs[4], kit = setup({ bowed: true }), plan = playPlan(s.read), beat = secondsPerBeat(s.bpm, 0.5), r = await play(kit, plan, { beat, bowed: true })
  const from = r.tones[0].t * 1000 + 200, to = r.tones.at(-1).t * 1000, path = kit.stage.bows.filter(([t]) => t > from && t < to)
  let still = 0, most = 0
  path.forEach(([t, spot], i) => { if (!i) return; const [t1, was] = path[i - 1]; still = Math.abs(spot - was) / (t - t1) * 1000 < 0.005 ? still + t - t1 : 0; most = Math.max(most, still) })
  assert.ok(most < 80, `활이 ${most.toFixed(0)}ms 멎음`)
})

timed('되풀이: 스무 바퀴를 돌아도 박이 같고, 음이 홀수 개인 줄은 바퀴마다 활 방향이 뒤집힌다', async () => {
  const s = songs[0], beat = secondsPerBeat(s.bpm, 1), line = playPlan(s.read, { index: 3, loop: true }), two = playPlan(s.read, { spot: hardSpots(s.read)[0] })
  busy = k => (k % 7 ? 5 : 90)
  for (const plan of [line, two]) {
    const kit = setup({ bowed: true }), r = await play(kit, plan, { beat, bowed: true }, plan.beats * beat * 20000)
    assert.ok(kit.beat.on && !r.end)
    assert.ok(r.tones.length >= plan.list.length * 19)
    r.tones.forEach((h, k) => assert.ok(near(h.t, r.tones[0].t + strokeAt(plan, k).at * beat, 1e-5)))
    kit.stage.hits.slice(0, 40).forEach((h, k) => assert.equal(h.way, k % 2 ? -1 : 1))
    kit.beat.stop()
  }
})

timed('긴 음: 지나간 박을 하나씩 알린다', async () => {
  const r = await play(setup({ show: false }), playPlan(songs[0].read, { index: 23 }), { beat: 0.6, bowed: false })
  assert.deepEqual(r.lits, [1, 1, 2, 3, 4])
})

timed('화면이 0.6초 멎었다 풀려도 그 뒤의 음은 제 박에 난다', async () => {
  const s = songs[1], beat = secondsPerBeat(s.bpm, 1), plan = playPlan(s.read), kit = setup({ show: false })
  let k = 0
  busy = () => (++k === 200 ? 600 : 0)
  const r = await play(kit, plan, { beat, bowed: false }), t0 = r.tones[0].t, grid = plan.list.map(q => t0 + q.at * beat)
  assert.ok(r.end && r.tones.length >= plan.list.length - 2, '건너뛴 음이 둘보다 많음')
  const off = r.tones.filter(h => !grid.some(g => near(h.t, g)))
  assert.ok(off.length <= 1 && off.every(h => grid.some(g => h.t - g > 0 && h.t - g < 0.12)))
})

timed('멈춤: 미리 맡긴 소리까지 0.1초 안에 멎고, 더 맡기지 않는다', async () => {
  const s = songs[1], plan = playPlan(s.read), beat = secondsPerBeat(s.bpm, 1), kit = setup({ show: false })
  for (let ms = 100; ms < 3000; ms += 85) {
    await play(kit, plan, { beat, bowed: false }, ms)
    const n = log.length, now = T / 1000
    kit.beat.stop()
    await flow(2000)
    assert.equal(log.length, n)
    for (const h of log) assert.ok(h.stops.at(-1) <= now + 0.08 + 1e-9, '멎지 않은 소리')
  }
})

timed('소리판이 도중에 멎으면 1초 뒤에 알리고 멈춘다', async () => {
  const kit = setup({ show: false }), plan = playPlan(songs[0].read)
  const first = await play(kit, plan, { beat: 0.6, bowed: false }, 2000)
  assert.ok(!first.stuck)
  frozen = T / 1000
  stuck = true
  const r = await play(kit, plan, { beat: 0.6, bowed: false }, 3000)
  stuck = false
  assert.ok(r.stuck && !kit.beat.on)
})

timed('소리판이 열리지 않으면 화면의 시계로 소리 없이 끝까지 간다', async () => {
  const s = songs[0], r = await play(setup({ show: false, alive: false }), playPlan(s.read), { beat: 0.6, bowed: false })
  assert.ok(r.end && r.notes.length === 25 && log.length === 0)
  r.notes.forEach(([, , t], k) => assert.ok(Math.abs((t - r.notes[0][2]) / 1000 - s.read.notes[k].beat * 0.6) < 0.03))
})

test('활 소리: 짧은 음도 긴 음과 크기가 같다(합성 엔진은 짧게 만든 소리를 키운다)', () => {
  const level = ({ wave, rate }, sec) => {
    let sum = 0
    for (let i = Math.round(0.12 * rate); i < sec * rate; i++) sum += wave[i] ** 2
    return 10 * Math.log10(sum)
  }
  for (const id of SONG_NOTES) {
    const long = renderVoice(jobOf({ id, sec: 2.4 }, true, 0))
    for (const sec of [0.3, 0.38, 0.6, 1.2]) { const off = level(renderVoice(jobOf({ id, sec }, true, 0)), sec) - level(long, sec); assert.ok(Math.abs(off) < 2, `${id} ${sec}초: ${off.toFixed(1)}dB`) }
  }
  assert.equal(jobOf({ id: 'D-open', sec: 0.3 }, true, 0).seconds, BOW_MIN)
  assert.ok(AHEAD < Math.min(...songs.flatMap(s => s.read.notes.map(x => x.dur * secondsPerBeat(s.bpm, 1)))), '소리를 맡기는 때가 가장 짧은 음보다 길다')
})
