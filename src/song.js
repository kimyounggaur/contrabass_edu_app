// '곡 연습' 화면: 듣기, 한 음씩, 어려운 곳, 따라 연주.
// 박과 소리는 beat.js와 tones.js가, 3D의 두 손은 pilot.js가 맡고, 여기서는 고르기, 글, 계이름 줄, 단추를 맡는다.
import './song.css'
import { $, $$, icon, pressed, toast } from './ui.js'
import { notes, staff } from './notes.js'
import { SONGS, SONG_NOTES, KEY_NAME } from './songs.js'
import { SPEEDS, GUIDE, readSong, hardSpots, spotText, spotIntro, pairKey, playPlan, isUp, secondsPerBeat, callIn, preview, countText, finished } from './score.js'
import { makeTones } from './tones.js'
import { makeBeat } from './beat.js'
import { makePilot } from './pilot.js'

const LISTEN = 0, ONE = 1, SPOT = 2, ALONG = 3
const WALKS = ['듣기', '한 음씩', '어려운 곳', '따라 연주']
const ONE_SEC = 1.4 // 한 음씩에서 소리를 내는 길이(초)
const PLACE = notes[SONG_NOTES.find(id => notes[id].finger)].posName
const bow = up => `<svg class="bow" viewBox="0 0 12 12" aria-hidden="true">${up ? '<path d="M2 1.5L6 10.5L10 1.5"/>' : '<path d="M2 11V2.8H10V11"/><path stroke-width="2.8" d="M1.3 3H10.7"/>'}</svg>` // 악보에 쓰는 활 표시

/** app: main.js가 넘겨주는 것들. state, prefs, sound, viewer, stop()(지금 연주를 멈춘다), render()(3D 운지 연습의 글을 다시 그린다) */
export function makeSongs({ state, prefs, sound, viewer, stop, render }) {
  const songs = []
  for (const s of SONGS) {
    try {
      const read = readSong(s)
      songs.push({ ...s, read, call: callIn(read), spots: hardSpots(read) })
    } catch (error) { console.error(error.message) } // 읽을 수 없는 곡은 목록에서 뺀다
  }

  let on = false, run = false, song = songs[0], walk = LISTEN, at = 0, spot = 0, loop = false, tech = 'pluck'
  let lit = 0, up = false, text = '', drawn = '', buttons = '', before = null, lock = null, seq = 0
  const speed = [0.7, 1, 0.5, 0.5] // 걸음마다의 빠르기
  const bowed = () => tech === 'bow'
  const now = () => song.read.notes[at]
  const pilot = makePilot({ viewer, bowed, calm: () => prefs.reduce })
  const tones = makeTones(sound)
  const beat = makeBeat({ tones, hand: pilot })
  viewer.hooks.frame = () => { if (on) pilot.frame() }
  viewer.hooks.ready = () => { if (on && !run) ready() } // 3D가 늦게 열렸을 때

  $('#songPick').innerHTML = songs.map((s, i) => `<option value="${i}">${s.title}</option>`).join('')
  $('#walks').innerHTML = WALKS.map((name, i) => `<button data-walk="${i}">${name}</button>`).join('')

  /* 열고 닫기 */
  function mark() {
    document.body.classList.toggle('singing', on)
    $('#song').hidden = !on
    for (const [id, here] of [['#home', !on], ['#songs', on]]) {
      if (here) $(id).setAttribute('aria-current', 'page')
      else $(id).removeAttribute('aria-current')
    }
  }
  function enter() {
    if (on) return
    stop()
    before = state.note
    on = true
    state.tech = tech
    mark()
    viewer.setView('left')
    sound.unlock() // 누른 김에 소리판을 깨워, 멈춰 있는 동안 소리를 만들어 둔다
    open(songs.indexOf(song))
    window.scrollTo({ top: 0 })
  }
  /** 3D 운지 연습으로 돌아간다. quiet: 바로 다른 음을 고를 것이라 손을 되돌리지 않는다 */
  function leave(quiet = false) {
    if (!on) return
    halt()
    on = false
    state.tech = null
    state.note = before
    mark()
    viewer.apply()
    if (quiet) return
    render()
    viewer.stop()
    viewer.syncHand()
  }
  function open(i) {
    song = songs[i]
    at = spot = 0
    walk = LISTEN
    drawn = ''
    $('#songPick').value = String(i)
    ready()
  }

  /* 멈추기 */
  function rest() { // 연주가 끝나거나 멈췄을 때 되돌릴 것
    run = false
    lit = 0
    $('#count').textContent = ''
    lock?.release().catch(() => {})
    lock = null
    $('#songTip').setAttribute('aria-live', 'polite')
  }
  function halt() {
    seq++
    beat.stop()
    tones.hush(true)
    pilot.rest()
    rest()
  }
  /** 창을 열거나 화면이 가려질 때 */
  function pause() {
    if (!on) return
    if (run) ready()
    else halt()
  }

  /* 멈춰 있는 화면 */
  const tip = () => preview(now().id, song.read.notes[at + 1]?.id, song.call, bowed())
  const planNow = () => playPlan(song.read, { index: at, loop, spot: walk === SPOT ? song.spots[spot] : null })
  const options = () => ({ beat: secondsPerBeat(song.bpm, speed[walk]), bowed: bowed(), loud: walk === ALONG ? GUIDE : 1 })
  function ready(said = '') {
    halt()
    const s = song.spots[spot], mine = seq
    up = walk !== SPOT && isUp(at)
    text = said || [
      `원곡: ${song.origin}. ${KEY_NAME}, ${PLACE}이에요.`,
      tip(),
      s ? spotIntro(s, song.call) : '이 곡에는 현을 바꾸는 곳이 없어요.',
      `예비 박 ${song.beats}번 뒤에 시작해요. 콘트라베이스로 함께 연주해 보세요. 앱의 소리는 작게 나요.`,
    ][walk]
    hold(walk === SPOT && s ? s.a : now().id)
    paint()
    if (walk !== ONE) setTimeout(() => { if (mine === seq && !$('dialog').open) beat.warm(planNow(), options()) }, 300) // 누르면 바로 나도록 소리를 만들어 둔다
  }
  /** 손을 그 음에 놓는다. 뜯는 손과 활이 바뀌면 바꾼 뒤에 다시 놓는다(활은 처음 고를 때 받는다) */
  async function hold(id) {
    const mine = seq
    pilot.stand(id, up)
    if (viewer.fits()) return
    await viewer.syncHand()
    if (on && mine === seq) pilot.stand(id, up)
  }
  function go(to, index = at) { walk = to; at = index; ready() }
  function line(d) {
    const to = song.read.lines[now().line + d]
    if (walk !== SPOT && to) go(walk, to[0])
  }

  /* 이어서 연주 */
  /** soon: 예비 박 없이(연주하는 동안 빠르기, 줄 되풀이, 주법을 바꾼 때) */
  async function play(soon = false) {
    halt()
    if (!tones.wake()) toast('이 브라우저에서는 곡의 소리를 낼 수 없어요.')
    const mine = seq, plan = planNow(), first = plan.list[0].id, count = walk === ALONG && !soon ? song.beats : 0, wait = pilot.far(first)
    run = true
    if (walk !== SPOT) at = plan.first
    up = isUp(plan.base)
    text = '소리를 준비하고 있어요.'
    $('#songTip').setAttribute('aria-live', 'off') // 연주하는 동안에는 음마다 읽지 않는다
    paint()
    await hold(first)
    if (mine !== seq) return
    beat.start(plan, {
      ...options(), count, wait,
      onStart() { text = count ? countText(first, song.call, bowed(), up) : '시작해요.'; paint() },
      onNote(q, after) {
        if (q.index !== undefined) at = q.index
        lit = 1
        up = q.up
        text = preview(q.id, after?.id, song.call, bowed())
        paint()
      },
      onCount(n) { $('#count').textContent = n || '' },
      onLit(n) { lit = n; dots() },
      onEnd(missed) {
        rest()
        text = walk === ALONG ? finished(speed[ALONG]) : missed ? '끝까지 들었어요. 소리가 빠진 곳은 한 번 더 누르면 다 나요.' : '끝까지 들었어요.'
        paint()
      },
      onStuck() { ready('소리가 멎어서 연습도 멈췄어요. 다시 눌러 주세요.') },
    })
    navigator.wakeLock?.request('screen').then(l => { if (mine === seq && run) lock = l; else l.release() }).catch(() => {}) // 연주하는 동안 화면이 꺼지지 않게 부탁한다
  }
  const again = () => { if (run) play(true); else ready() }

  /* 한 음씩 */
  function sing() {
    halt()
    if (!tones.wake()) toast('이 브라우저에서는 곡의 소리를 낼 수 없어요.')
    const { id } = now()
    up = isUp(at)
    text = tip()
    paint()
    const wait = pilot.far(id) ? 0.5 : bowed() ? 0.3 : 0 // 손이나 활이 제자리로 갈 틈
    pilot.aim(up)
    beat.start({ list: [{ id, at: 0, dur: 1, index: at }], beats: 1, cycle: false, base: at }, { beat: ONE_SEC, bowed: bowed(), wait, onNote() {}, onCount() {}, onLit() {}, onEnd() {}, onStuck() { ready() } })
  }
  function turn(d) {
    const to = at + d >= song.read.notes.length ? 0 : at + d
    if (to < 0) return
    at = to
    sing()
  }

  /* 화면 */
  function paint() {
    if (!on) return
    const { lines } = song.read, l = now().line, n = notes[walk === SPOT && !run && song.spots[spot] ? song.spots[spot].a : now().id]
    $('#songName').textContent = song.title
    $('#songLine').textContent = walk === SPOT ? '' : `${l + 1} / ${lines.length}줄`
    $('#songPrev').disabled = walk === SPOT || !l
    $('#songNext').disabled = walk === SPOT || l === lines.length - 1
    $('#songSol').textContent = n.sol
    $('#songAbc').textContent = n.abc
    $('#songReal').textContent = n.sounding
    if ($('#songScore').dataset.note !== n.abc) { $('#songScore').dataset.note = n.abc; $('#songScore').innerHTML = staff(n) }
    $('#songTip').textContent = text
    pressed('[data-walk]', el => Number(el.dataset.walk) === walk)
    pressed('[data-tech]', el => el.dataset.tech === tech)
    strip()
    acts()
    $('main').classList.toggle('playing', run)
  }
  function acts() {
    const b = (act, label, { sign = '', main = false, press } = {}) => `<button data-act="${act}"${main ? ' class="primary"' : ''}${press === undefined ? '' : ` aria-pressed="${press}"`}>${sign ? icon(sign) : ''}<span>${label}</span></button>`
    const go = run ? b('halt', '멈추기', { sign: 'Square', main: true }) : b('play', ['듣기', '', '되풀이', '시작'][walk], { sign: 'Play', main: true })
    const html = walk === ONE
      ? b('back', '이전 음') + b('sing', '다시 듣기', { sign: 'Volume2' }) + b('turn', at === song.read.notes.length - 1 ? '처음으로' : '다음 음', { main: true })
      : go + b('speed', `빠르기 ${Math.round(speed[walk] * 100)}%`) + (walk === SPOT ? '' : b('loop', '줄 되풀이', { press: loop }))
    if (buttons === html) return // 같은 단추이면 다시 만들지 않는다. 누르는 도중에 바뀌면 눌리지 않는다
    const el = $('#acts'), focus = el.contains(document.activeElement) ? document.activeElement.dataset.act : ''
    el.innerHTML = buttons = html
    if (focus) (el.querySelector(`[data-act="${focus}"]`) || el.firstElementChild).focus({ preventScroll: true })
    $('#widePlay').innerHTML = walk === ONE ? icon('Volume2') + '다시 듣기' : go.replace(/<\/?button[^>]*>/g, '')
  }
  /** 계이름 줄. 줄이나 활 방향이 바뀔 때만 새로 만들고, 그 밖에는 칸의 표시만 옮긴다 */
  function strip() {
    const el = $('#strip'), [from, to] = song.read.lines[now().line], flip = up !== isUp(at)
    const key = [song.id, walk === SPOT, from, tech, flip].join()
    if (key !== drawn) {
      drawn = key
      el.className = walk === SPOT ? 'spots' : ''
      if (walk === SPOT) {
        el.style.gridTemplateColumns = `repeat(${Math.max(1, song.spots.length)},minmax(0,1fr))`
        el.innerHTML = song.spots.map((s, i) => `<li><button data-spot="${i}">${song.call(s.a)} · ${song.call(s.b)}<small>${spotText(s)}</small></button></li>`).join('')
      } else {
        const list = song.read.notes.slice(from, to), hard = new Set(song.spots.map(s => s.key))
        el.style.gridTemplateColumns = list.map((q, i) => `minmax(${i && q.bar !== list[i - 1].bar ? 30 : 25}px,${q.dur}fr)`).join(' ')
        el.innerHTML = list.map((q, i) => {
          const n = notes[q.id], bar = i && q.bar !== list[i - 1].bar, h = i && hard.has(pairKey(list[i - 1].id, q.id)), u = isUp(q.index) !== flip
          const say = [`${n.sol} ${n.abc}`, `${n.str}현 ${n.fingerName}`, `${q.dur}박`, bowed() && (u ? '올림활' : '내림활'), h && '어려운 곳'].filter(Boolean).join(', ')
          return `<li class="${[bar && 'bar', h && 'hard', q.dur < 1 && 'thin'].filter(Boolean).join(' ')}" aria-label="${say}"><small>${n.str}·${n.finger}</small><b>${n.sol}</b><small>${n.abc}</small>${bowed() ? bow(u) : ''}${q.dur >= 2 ? `<span class="dots">${'<u></u>'.repeat(q.dur)}</span>` : ''}</li>`
        }).join('')
      }
    }
    if (walk === SPOT) { pressed('[data-spot]', b => Number(b.dataset.spot) === spot); return }
    ;[...el.children].forEach((li, i) => {
      const d = i - (at - from)
      li.dataset.s = d === 0 ? 'now' : d < 0 && run ? 'done' : d === 1 ? 'next' : ''
      if (d === 0) li.setAttribute('aria-current', 'step')
      else li.removeAttribute('aria-current')
    })
    dots()
  }
  /** 두 박 이상인 음: 지나간 박만큼 점을 채운다 */
  function dots() {
    const from = song.read.lines[now().line][0]
    ;[...$('#strip').children].forEach((li, i) => li.querySelectorAll('.dots u').forEach((u, j) => u.classList.toggle('lit', i === at - from && j < lit)))
  }

  /* 누르기 */
  function press(act) {
    if (act === 'main') act = walk === ONE ? 'turn' : run ? 'halt' : 'play'
    if (act === 'play') play()
    else if (act === 'halt') ready()
    else if (act === 'turn') turn(1)
    else if (act === 'back') turn(-1)
    else if (act === 'sing') sing()
    else if (act === 'loop') { loop = !loop; again() }
    else if (act === 'speed') { speed[walk] = SPEEDS[(SPEEDS.indexOf(speed[walk]) + 1) % SPEEDS.length]; again() }
  }
  const step = d => { if (walk === ONE) turn(d); else line(d) }
  $('#songPick').onchange = e => { open(Number(e.target.value)); e.target.blur() }
  $('#songPrev').onclick = () => line(-1)
  $('#songNext').onclick = () => line(1)
  $$('[data-tech]').forEach(el => { el.onclick = () => { if (tech === el.dataset.tech) return; tech = state.tech = el.dataset.tech; again() } })
  $('#walks').onclick = e => { const b = e.target.closest('button'); if (b) go(Number(b.dataset.walk)) }
  $('#acts').onclick = e => { const b = e.target.closest('button'); if (b) press(b.dataset.act) }
  $('#strip').onclick = e => {
    const b = e.target.closest('[data-spot]')
    if (!b) return
    const was = run
    spot = Number(b.dataset.spot)
    go(SPOT)
    if (was) play()
  }
  /** 단축키. 곡 연습이 열려 있으면 true. 숫자 곡 고르기, Space 큰 단추, ← → 앞뒤 줄(한 음씩에서는 앞뒤 음), Esc 멈추기 */
  function key(e) {
    if (!on) return false
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return true // 음을 고르는 단축키는 곡 연습에서 듣지 않는다
    const digit = Number(/^(?:Digit|Numpad)([1-9])$/.exec(e.code)?.[1])
    if (e.key === 'Escape') { if (viewer.expanded()) viewer.expand(false); else if (run) ready(); return true }
    if (e.code === 'Space') { if (e.target.matches('button:focus-visible')) return true; e.preventDefault(); if (!e.repeat) press('main'); return true }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); step(e.key === 'ArrowLeft' ? -1 : 1); return true }
    if (songs[digit - 1]) { e.preventDefault(); if (!e.repeat) open(digit - 1) }
    return true
  }
  /** 크게 보기의 가운데 단추 */
  const wide = () => press(walk === ONE ? 'sing' : 'main')
  return { enter, leave, pause, key, step, wide, get on() { return on } }
}
