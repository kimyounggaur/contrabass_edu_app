// 박자: 재생 계획(score.js의 playPlan)을 소리판의 시계에 맞춰 흘린다.
// 0.025초마다 시계를 보고, 곧 날 소리를 미리 맡기고, 손을 소리보다 먼저 떠나게 하고, 음이 나는 순간을 알려 준다.
// 화면 타이머로 음을 하나씩 내면 3D를 그리느라 바쁠 때마다 박이 밀린다. 여기서는 때를 모두 첫 음에서 세므로 밀림이 쌓이지 않는다.
import { strokeAt } from './score.js'

export const START = 0.35   // 누른 뒤 첫 박까지의 틈(초)
export const AHEAD = 0.25   // 소리를 이만큼 앞까지 미리 맡긴다(초). 가장 짧은 음(0.3초)보다 짧아야 한다
const TICK = 25             // 시계를 보는 틈(ms)
const WAIT = 1000           // 소리판이 열리기를, 또는 다시 흐르기를 기다리는 가장 긴 때(ms)
const MAKE = 4000           // 첫 재생에서 소리가 만들어지기를 기다리는 가장 긴 때(ms)
const pause = ms => new Promise(done => setTimeout(done, ms))

/**
 * tones: 소리(tones.js)
 * hand: { lead(음): 소리보다 얼마나 먼저 떠나야 하는가(초), go(음, 날 때(performance.now)), follow(): 화면을 계속 그리게 한다 }
 */
export function makeBeat({ tones, hand }) {
  let run = null, turn = 0
  function stop() {
    turn++
    if (!run) return
    clearInterval(run.timer)
    run = null
    tones.hush(true)
  }
  /** 이 음의 길이까지 적은 음 */
  const strokeOf = (r, n) => { const q = strokeAt(r.plan, n); return q && { ...q, sec: q.dur * r.beat, before: q.gap === null ? null : q.gap * r.beat } }
  /** 한 번 도는 데(되풀이하면 두 번. 활 방향이 뒤집힌 소리까지) 쓰는 소리들, 나는 차례로 */
  function tonesOf(r) {
    const list = [], seen = new Set()
    for (let n = 0; n < r.plan.list.length * (r.plan.cycle ? 2 : 1); n++) {
      const { id, sec, up, end } = strokeOf(r, n), key = [id, sec, r.bowed && up, end].join()
      if (!seen.has(key)) { seen.add(key); list.push({ id, sec, up, end }) }
    }
    return list
  }

  /**
   * plan: 재생 계획, beat: 한 박(초), bowed: 활, count: 예비 박의 수, loud: 소리의 크기, wait: 첫 박까지 더 기다리는 때(초)
   * onStart(): 소리가 준비되어 곧 시작한다, onNote(지금 음, 다음 음), onCount(몇째 예비 박, 끝나면 0), onLit(지금 음에서 몇째 박), onEnd(소리를 못 낸 음의 수), onStuck(): 소리판이 멎었다
   */
  async function start(plan, options) {
    stop()
    const mine = turn, open = tones.wake()
    const r = run = { plan, count: 0, loud: 1, wait: 0, ...options, click: 0, book: 0, hand: 0, show: -1, lit: 0, said: 0, slow: 0, last: 0, missed: 0, timer: 0 }
    if (open) {
      const list = tonesOf(r), done = tones.prepare(list, r.bowed), until = performance.now() + WAIT
      await Promise.race([done, pause(MAKE)]) // 느린 기기에서는 나머지를 연주하는 동안 만든다
      while (mine === turn && !tones.live && performance.now() < until) await pause(20)
    }
    if (mine !== turn) return // 기다리는 사이에 멈추거나 다른 것을 시작했다
    r.sound = open && tones.live
    r.now = r.sound ? () => tones.time : () => performance.now() / 1000 // 소리판을 열 수 없으면 화면의 시계로 소리 없이 간다
    r.seen = r.now()
    r.seenAt = performance.now()
    r.t0 = r.seen + START + r.wait + r.count * r.beat
    r.timer = setInterval(tick, TICK)
    r.onStart?.()
    tick()
  }

  function tick() {
    const r = run
    if (!r) return
    const now = r.now(), at = performance.now(), when = q => r.t0 + q.at * r.beat
    if (now !== r.seen) { r.seen = now; r.seenAt = at } // 전화가 오거나 해서 소리판이 멎은 때
    else if (at - r.seenAt > WAIT) { stop(); r.onStuck(); return }
    let q

    // 1) 소리: 곧 날 딱 소리와 음을 미리 맡긴다. 화면이 바빠도 소리는 맡긴 때에 난다. 이미 0.1초 넘게 늦은 음은 건너뛴다
    for (; r.click < r.count; r.click++) {
      const t = r.t0 - (r.count - r.click) * r.beat
      if (t >= now + AHEAD) break
      if (r.sound) tones.click(Math.max(t, now), r.click === 0)
    }
    for (; (q = strokeOf(r, r.book)) && when(q) < now + AHEAD; r.book++) {
      if (r.sound && when(q) > now - 0.1 && !tones.play(q, r.bowed, when(q), r.loud)) r.missed++
    }

    // 2) 손: 음마다 떠나야 하는 때가 다르다. 느린 기기에서는 시계를 보는 틈이 벌어지므로 벌어진 만큼(slow) 더 일찍 떠난다
    if (r.last) r.slow += (Math.max(0, at - r.last - TICK) / 1000 - r.slow) * 0.1
    r.last = at
    const heard = now - (r.sound ? tones.late : 0) // 지금 귀에 닿는 소리의 때
    let due = null
    for (; (q = strokeOf(r, r.hand)) && heard >= when(q) - hand.lead(q) - Math.min(0.15, r.slow * 2); r.hand++) due = q
    if (due) hand.go(due, at + (when(due) - heard) * 1000)
    hand.follow()

    // 3) 알림: 예비 박의 수, 음이 나는 순간, 그 음에서 지나간 박
    if (r.count) {
      const b = Math.floor((heard - r.t0) / r.beat + 1e-6) + r.count + 1, said = b > 0 && b <= r.count ? b : 0
      if (said !== r.said) { r.said = said; r.onCount(said) }
    }
    let moved = false
    while ((q = strokeOf(r, r.show + 1)) && heard >= when(q) - 1e-6) { r.show++; moved = true }
    if (moved) {
      r.lit = 0
      r.onNote(strokeOf(r, r.show), strokeOf(r, r.show + 1))
      if (run !== r) return
    }
    if (!r.plan.cycle && heard >= r.t0 + r.plan.beats * r.beat) {
      clearInterval(r.timer) // 끝난 뒤에도 마지막 음의 울림은 남긴다
      run = null
      turn++
      r.onEnd(r.missed)
      return
    }
    if (r.show >= 0) {
      const lit = Math.floor((heard - when(strokeOf(r, r.show))) / r.beat + 1e-6) + 1
      if (lit !== r.lit) { r.lit = lit; r.onLit(lit) }
    }
  }
  /** 멈춰 있는 동안 소리를 미리 만들어 둔다. 아직 소리판을 깨우지 않았으면 하지 않는다 */
  function warm(plan, options) { if (tones.live) tones.prepare(tonesOf({ plan, ...options }), options.bowed) }
  return { start, stop, warm, get on() { return Boolean(run) } }
}
