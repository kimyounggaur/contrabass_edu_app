// 곡에서 3D의 두 손을 박에 맞춘다.
// 3D 엔진(public/model/)은 고치지 않는다. 엔진이 내어 주는 값(state, finger, arco, ring)을 화면을 한 번 그릴 때마다 고쳐서,
// 왼손은 음이 나는 순간에 다 짚고, 뜯는 검지는 그 순간에 줄을 놓고, 활은 그 순간에 방향을 바꾸게 한다.
// 남은 움직임을 남은 시간으로 나누어 빠르기를 정하므로, 화면이 느려도 어긋남이 쌓이지 않는다.
import { notes } from './notes.js'
import { SONG_NOTES } from './songs.js'

export const LAP = { P: 0.17, S: 0.05, F: 0.15, O: 0.15, H: 0.14 } // 검지의 구간마다 걸리는 때(초). public/model/motion.js의 LAP과 같아야 한다
const PULL = LAP.P + LAP.S          // 당기기 시작해서 줄을 놓을 때까지
const SHARE = 0.5                   // 움직임은 앞뒤 음 가운데 짧은 쪽의 이만큼 안에서 끝낸다
const MOVE = { pluck: 0.55, again: 0.32, bow: 0.28, cross: 0.34, first: 0.75 } // 넉넉할 때 움직임에 쓰는 때(초)
const MIDDLE = 0.45                 // 활털에서 긋는 구간의 가운데(0 프로그 ~ 1 활끝)
const CLOSE = ['hold', 'under', 'eye'] // 활 잡은 손을 가까이 보는 자리
const clamp = (x, a, b) => Math.min(b, Math.max(a, x))
/** 활이 간 몫. 처음과 끝만 부드럽고 가운데는 고르다 */
const glide = t => { const r = 0.1, k = 1 - r; return t <= 0 ? 0 : t >= 1 ? 1 : t < r ? t * t / (2 * r) / k : t > 1 - r ? 1 - (1 - t) ** 2 / (2 * r) / k : (t - r / 2) / k }
/** 긋는 구간의 반. 짧은 음은 활을 짧게 쓴다 */
export const reach = sec => clamp(0.08 + 0.1 * sec, 0.11, 0.25)
/** 검지가 줄을 놓을 때까지 남은 때(left, 엔진의 초)와 지나야 할 구간의 수(parts) */
export function toFree(f) {
  let left = (1 - f.u) * LAP[f.b], parts = 1
  if (f.b === 'S' || (f.b === 'P' && !f.todo.length)) return { left, parts }
  for (const k of f.todo) { left += LAP[k]; parts++; if (k === 'S') return { left, parts } }
  return { left: left + PULL, parts: parts + 2 } // 아직 뜯으라고 하지 않았다
}

/**
 * viewer: viewer.js가 돌려주는 것. bowed(): 활인가, calm(): 움직임을 줄이는가
 * 음 q: score.js의 strokeAt에 sec(길이), before(앞 음의 길이)를 더한 것
 */
export function makePilot({ viewer, bowed, calm }) {
  let next = null    // 곧 날 음
  let sweep = null   // 지금 긋는 활: { from, to, at, ms }
  let step = 1 / 60  // 화면을 한 번 그리는 데 걸리는 때(초). 느린 기기에서는 구간마다 반 번씩 늦으므로 그만큼 앞당긴다
  let seen = 0
  const stageOf = () => viewer.stage

  /** 하던 움직임을 그 자리에서 마친다 */
  function finish(stage) {
    const { state, finger } = stage, m = state.move
    state.next = null
    if (m) { stage.poke(1); state.move = null }
    if (!stage.bowing() && (finger.busy || (m && m.c !== m.d))) finger.lay('H', 'H', 1)
    next = null
  }
  function quiet(stage) {
    const { ring } = stage
    if (ring.on && !ring.quiet) { ring.quiet = true; ring.fade = 0.12 }
  }
  /** 활을 그 자리에 놓는다 */
  function putBow(stage, spot) {
    const { arco, state } = stage
    if (!state.move) { arco.spot = spot; stage.putBow(); return }
    // 왼손이 옮겨 가는 동안에는 엔진이 활을 다시 놓는다. 활 잡은 손을 가까이 보고 있으면 화면이 활을 놓치지 않게 함께 옮긴다
    if (state.fly && CLOSE.includes(state.view)) {
      const { bowing } = stage.held.kit
      const was = bowing.place(arco.n, arco.spot, arco.lift).p.clone(), by = bowing.place(arco.n, spot, arco.lift).p.clone().sub(was)
      state.fly.a.at.add(by)
      state.fly.b.at.add(by)
    }
    arco.spot = spot
  }
  /** 활이 방향을 바꾸어 새 음을 긋기 시작한다 */
  function draw(stage, q) {
    if (stage.state.move) { const keep = next; finish(stage); next = keep }
    const { arco, state } = stage, { bowing } = stage.held.kit
    stage.pluck() // 줄이 떨리기 시작한다. 활의 움직임은 아래에서 맡는다
    arco.stroke = null
    arco.way = q.up ? -1 : 1
    sweep = { from: arco.spot, to: bowing.spotOf('EADG'.indexOf(state.grip), MIDDLE + (q.up ? -1 : 1) * reach(q.sec)), at: q.at, ms: q.sec * 1000, end: q.end }
    q.done = true
  }

  /** 화면을 한 번 그릴 때마다 viewer가 부른다 */
  function frame() {
    const stage = stageOf()
    if (!stage) return
    const { state, finger } = stage, now = performance.now(), q = next
    let speed = 1
    if (now > seen && now - seen < 250) step += ((now - seen) / 1000 - step) * 0.15
    seen = now
    if (q && !q.done) {
      const left = (q.at - now) / 1000
      if (stage.bowing()) {
        if (left <= step / 2) draw(stage, q)
        else if (state.move) hurry(state, left - step / 2, 1)
      } else if (state.move) {
        const rest = Math.max(0.001, left - q.pull - step * 1.5), back = state.move.c === state.move.d && !finger.busy ? toFree(finger).left - PULL : 0
        speed = Math.max(1, back / rest) // 같은 줄이면 검지는 그동안 돌아와 줄에 건다
        hurry(state, rest, speed)
      } else if (state.plucked !== null) q.done = true
      else { const f = toFree(finger); speed = clamp(f.left / Math.max(left - step * f.parts / 2, 0.001), 0.4, 20) }
    }
    if (sweep) {
      const t = (now - sweep.at) / sweep.ms
      putBow(stage, sweep.from + (sweep.to - sweep.from) * glide(t))
      if (t >= 1) { if (sweep.end) quiet(stage); sweep = null }
    }
    state.speed = speed
  }
  /** 남은 움직임이 rest초 뒤에 끝나게 한다. speed: 엔진의 시간이 흐르는 빠르기 */
  function hurry({ move, fly }, rest, speed) {
    move.time = Math.max(0.001, speed * rest / (1 - move.u))
    if (fly?.follow && fly.u < 1) fly.length = Math.max(0.001, speed * rest / (1 - fly.u))
  }

  return {
    frame,
    /** 소리보다 얼마나 먼저 떠나야 하는가(초) */
    lead(q) {
      const stage = stageOf(), from = q.prev ?? stage?.state.note, same = from === q.id, late = step > 0.025 ? Math.min(0.15, step * 1.5) : 0
      if (!stage || calm()) return same ? 0 : 0.12
      if (bowed() && same) return 0.02
      const room = q.before === null ? MOVE.first : SHARE * Math.min(q.before, q.sec)
      if (q.before === null && !same) return MOVE.first
      return late + Math.min(room, bowed() ? (notes[from].str === notes[q.id].str ? MOVE.bow : MOVE.cross) : same ? MOVE.again : MOVE.pluck)
    },
    /** 새 음으로 떠난다. at: 그 음이 귀에 들릴 때(performance.now의 ms) */
    go(q, at) {
      const stage = stageOf()
      viewer.show(q.id)
      if (!stage) return
      finish(stage)
      if (calm()) { stage.setNote(q.id, { quiet: true }); return }
      const left = Math.max(0, (at - performance.now()) / 1000), moving = q.id !== stage.state.note
      next = { ...q, at, done: false, pull: Math.min(PULL, left * (moving ? 0.42 : 1)) }
      if (moving) stage.setNote(q.id, { quiet: stage.bowing() }) // 뜯기는 다 옮긴 뒤에 엔진이 이어서 뜯는다
      else if (!stage.bowing()) stage.pluck()
      frame()
      stage.wake()
    },
    follow() { stageOf()?.wake() },
    /** 그 음까지 옮겨 가는 데 걸리는 때(초) */
    far: id => { const stage = stageOf(); return !stage || calm() || stage.state.note === id ? 0 : stage.timeTo(id) },
    /** 소리 없이 그 음의 자리에 선다. up: 올림활로 시작할 음 */
    stand(id, up = false) {
      const stage = stageOf()
      viewer.show(id)
      if (!stage) return
      const { state, arco } = stage
      finish(stage)
      sweep = null
      quiet(stage)
      state.speed = 1
      const home = SONG_NOTES.map(k => notes[k]).filter(n => n.finger), { pos } = home[0]
      if (!state.shape.split(':')[0].endsWith('-' + pos)) stage.setNote((home.find(n => n.str === notes[id].str) || home[0]).id, { instant: true, quiet: true }) // 먼저 곡의 포지션으로 간다
      if (state.note !== id) stage.setNote(id, { quiet: true })
      if (stage.bowing()) { arco.stroke = null; stage.setSpot(MIDDLE + (up ? 1 : -1) * reach(1.2)) }
      stage.wake()
    },
    /** 활을 그 방향의 처음 자리로 옮겨 둔다 */
    aim(up) { const stage = stageOf(); if (stage?.bowing()) stage.setSpot(MIDDLE + (up ? 1 : -1) * reach(1.2)) },
    /** 하던 것을 멈춘다 */
    rest() {
      const stage = stageOf()
      if (!stage) return
      finish(stage)
      sweep = null
      quiet(stage)
      stage.wake()
    },
  }
}
