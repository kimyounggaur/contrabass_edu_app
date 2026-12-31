// 곡의 계산: 곡 읽기, 어려운 곳, 재생 계획, 활 방향, 안내 문장.
// 화면과 소리와 3D를 모르는 함수만 둔다. 검사(tests/)도 이 파일을 쓴다.
import { notes } from './notes.js'
import { SONG_NOTES, TONIC } from './songs.js'

export const SPEEDS = [0.5, 0.7, 1]   // 빠르기
export const GUIDE = 0.45             // 따라 연주에서 길잡이 소리의 크기
const SPOT_BEATS = 2                  // 어려운 곳에서 한 음의 박 수
const SOLFEGE = ['도', '도♯', '레', '레♯', '미', '파', '파♯', '솔', '솔♯', '라', '라♯', '시']
const STRINGS = 'EADG'

/**
 * 곡 읽기: 적힌 계이름 → 도에서의 반음 수 → 기보음 → 곡에 쓰는 운지.
 * notes[{ id, beat(처음부터의 박), dur, line, bar, index }], lines[[처음, 끝 다음]], bars[마디마다 박의 합], beats
 */
export function readSong(song, tonic = TONIC, use = SONG_NOTES) {
  const byPitch = new Map(use.map(id => [notes[id].written, id]))
  const list = [], lines = [], bars = []
  let beat = 0
  song.lines.forEach((text, line) => {
    const from = list.length
    for (const barText of text.split('|')) {
      let sum = 0
      for (const token of barText.trim().split(/\s+/)) {
        const [raw, len] = token.split(':')
        let name = raw, octave = 0
        while (name.startsWith('낮은')) { octave -= 12; name = name.slice(2) }
        while (name.startsWith('높은')) { octave += 12; name = name.slice(2) }
        const degree = SOLFEGE.indexOf(name), dur = len === undefined ? 1 : Number(len)
        if (degree < 0 || !(dur > 0)) throw new Error(`${song.title}: 읽을 수 없는 음이에요 (${token})`)
        const id = byPitch.get(tonic + degree + octave)
        if (!id) throw new Error(`${song.title}: 곡에 쓰는 운지에 없는 음이에요 (${token})`)
        list.push({ id, beat, dur, line, bar: bars.length, index: list.length })
        beat += dur
        sum += dur
      }
      bars.push(sum)
    }
    lines.push([from, list.length])
  })
  return { notes: list, lines, bars, beats: beat }
}
/** 곡이 쓰는 운지(낮은 음부터) */
export const notesOf = read => [...new Set(read.notes.map(x => x.id))].sort((a, b) => notes[a].midi - notes[b].midi)

/* 어려운 곳 */
const crossing = (a, b) => Math.abs(STRINGS.indexOf(notes[a].str) - STRINGS.indexOf(notes[b].str))
/** 어려움: 줄을 바꾸면 2점, 새 줄을 짚어야 하면 1점 더, 앞 음도 짚고 있었으면(누른 채 줄을 건너간다) 1점 더, 사이의 줄을 건너뛰면 1점 더. 같은 줄에서 손가락만 바뀌면 1점 */
export function hardness(a, b) {
  if (a === b) return 0
  const d = crossing(a, b)
  if (!d) return 1
  return 2 + (notes[b].finger ? notes[a].finger ? 2 : 1 : 0) + (d > 1 ? 1 : 0)
}
export const pairKey = (a, b) => [a, b].sort((x, y) => notes[x].midi - notes[y].midi).join('|')
/** 줄을 바꾸는 짝(2점 이상)을 어려운 순, 자주 나오는 순, 먼저 나오는 순으로 많아야 most개. 방향만 다른 짝은 하나로 치고 더 어려운 방향을 앞에 둔다 */
export function hardSpots(read, most = 3) {
  const found = new Map()
  for (let i = 1; i < read.notes.length; i++) {
    const a = read.notes[i - 1].id, b = read.notes[i].id, score = hardness(a, b)
    if (score < 2) continue
    const key = pairKey(a, b), seen = found.get(key)
    if (!seen) found.set(key, { a, b, key, score, times: 1, at: i })
    else { seen.times++; if (score > seen.score) Object.assign(seen, { a, b, score }) }
  }
  return [...found.values()].sort((x, y) => y.score - x.score || y.times - x.times || x.at - y.at).slice(0, most)
}
export const spotText = s => `${notes[s.a].str}현 ↔ ${notes[s.b].str}현`

/* 재생 계획 */
/**
 * 어려운 곳이면 두 음을 두 박씩(멈출 때까지), 줄 되풀이면 지금 줄(멈출 때까지), 아니면 지금 음부터 끝까지(한 번).
 * list[{ id, at(이 재생의 처음부터의 박), dur, index? }], beats(한 바퀴의 박), cycle(되풀이하는가), first(화면이 가 있을 음), base(활 방향을 세는 처음)
 */
export function playPlan(read, { index = 0, loop = false, spot = null } = {}) {
  if (spot) return { list: [spot.a, spot.b].map((id, k) => ({ id, at: k * SPOT_BEATS, dur: SPOT_BEATS })), beats: 2 * SPOT_BEATS, cycle: true, first: index, base: 0 }
  const { notes: list, lines } = read
  let from = index, to = list.length
  if (loop) [from, to] = lines[list[index].line]
  else if (from >= list.length - 1) from = 0 // 마지막 음에 있으면 처음부터
  const start = list[from].beat, last = list[to - 1]
  return { list: list.slice(from, to).map(x => ({ id: x.id, at: x.beat - start, dur: x.dur, index: x.index })), beats: last.beat + last.dur - start, cycle: loop, first: from, base: from }
}
/**
 * 계획의 n째 음(0부터, 되풀이하면 끝없이 이어진다). 끝났으면 null.
 * at: 첫 음에서 센 박, prev와 gap: 바로 앞 음과 그 길이(첫 음은 null), up: 올림활인가(곡의 첫 음이 내림활이고 한 음에 한 활씩 번갈아 간다), end: 이 재생의 마지막 음인가
 */
export function strokeAt(plan, n) {
  const size = plan.list.length
  if (n < 0 || (!plan.cycle && n >= size)) return null
  const k = n % size, x = plan.list[k], before = plan.list[k ? k - 1 : size - 1]
  return { ...x, k, n, at: Math.floor(n / size) * plan.beats + x.at, prev: n ? before.id : null, gap: n ? before.dur : null, up: isUp(plan.base + n), end: !plan.cycle && n === size - 1 }
}
export const isUp = n => n % 2 === 1
export const secondsPerBeat = (bpm, speed) => 60 / (bpm * speed)

/* 안내 문장. 앱의 말투(~해요)와 손가락 이름을 그대로 쓴다 */
const spoken = text => text.replace('♯', '샵')
const batchim = text => (spoken(text).charCodeAt(spoken(text).length - 1) - 0xac00) % 28 > 0
const particle = (id, yes, no) => batchim(notes[id].sol) ? yes : no
/** 음을 부르는 이름. 같은 계이름이 두 높이로 나오는 곡(아리랑의 라)에서는 음이름을 붙인다 */
export function callIn(read) {
  const ids = notesOf(read)
  const twice = id => ids.some(x => x !== id && notes[x].sol === notes[id].sol)
  return id => notes[id].sol + (twice(id) ? `(${notes[id].abc})` : '')
}
const PRESS = { 1: '검지로 눌러요', 2: '중지로 눌러요', 4: '새끼로 누르고 앞의 세 손가락으로 받쳐요' }
/** 왼손이 할 일 한 문장 */
export function moveText(a, b) {
  const [x, y] = [notes[a], notes[b]]
  if (x.str !== y.str) {
    if (y.finger) return `${y.str}현으로 옮겨 ${PRESS[y.finger]}.`
    return x.finger ? `손가락을 떼고 ${y.str}현을 개방현으로 울려요.` : `${y.str}현으로 옮겨 개방현으로 울려요.`
  }
  if (!y.finger) return `${x.finger > 1 ? '손가락을 모두' : '검지를'} 떼고 개방현으로 울려요.`
  if (!x.finger) return `${y.str}현을 ${PRESS[y.finger]}.`
  return y.finger > x.finger ? `${x.finger > 1 ? '누르던 손가락' : '검지'}은 그대로 두고 새끼까지 눌러요.`.replace('검지은', '검지는') : `${y.finger > 1 ? '검지와 중지' : '검지'}만 남기고 나머지는 떼요.`
}
export function preview(id, next, call, bowed = false) {
  if (!next) return '마지막 음이에요.'
  const name = call(next) + particle(next, '이에요', '예요')
  if (id === next) return `다음도 ${name}. 왼손은 그대로 두고 ${bowed ? '활만 바꿔 그어요' : '한 번 더 뜯어요'}.`
  return `다음은 ${name}. ${moveText(id, next)}`
}
/** up: 올림활로 시작할 음(곡의 가운데에서 시작하면 그럴 수 있다) */
export function countText(first, call, bowed, up = false) {
  const n = notes[first]
  const hand = n.finger ? `${n.str}현을 ${n.finger === 4 ? '새끼' : n.fingerName}로 짚고 기다려요.` : `왼손은 떼고 ${n.str}현을 준비해요.`
  return `곧 시작해요. 첫 음은 ${call(first)}${particle(first, '이에요', '예요')}. ${hand}${bowed ? ` ${up ? '올림활' : '내림활'}로 시작해요.` : ''}`
}
export const spotIntro = (s, call) => `${call(s.a)}${particle(s.a, '과', '와')} ${call(s.b)}${particle(s.b, '을', '를')} 두 박씩 오가요. ${notes[s.a].str}현과 ${notes[s.b].str}현을 바꿔 가며 연주해요.`
export const finished = speed => {
  const next = SPEEDS[SPEEDS.indexOf(speed) + 1]
  return next ? `끝까지 했어요. 다음에는 ${Math.round(next * 100)}%로 해 보세요.` : '제 빠르기로 끝까지 했어요.'
}
