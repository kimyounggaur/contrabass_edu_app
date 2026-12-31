// 곡 자료와 계산, 안내 문장을 본다. npm test로 다른 검사와 함께 돈다
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { notes } from '../src/notes.js'
import { SONGS, SONG_NOTES, TONIC, KEY_NAME } from '../src/songs.js'
import * as S from '../src/score.js'

const read = id => S.readSong(SONGS.find(s => s.id === id))
const [A2, B2, D3, E3, F3, G3, A3, B3] = SONG_NOTES

test('곡에 쓰는 운지: 모두 개방현이거나 제1포지션이고, 라장조의 음이고, 정지 그림이 있다', () => {
  assert.equal(new Set(SONG_NOTES.map(id => notes[id].written)).size, SONG_NOTES.length)
  assert.deepEqual(SONG_NOTES.map(id => notes[id].abc), ['A2', 'B2', 'D3', 'E3', 'F♯3', 'G3', 'A3', 'B3'])
  for (const id of SONG_NOTES) {
    assert.ok(['', 'p1'].includes(notes[id].pos), id)
    assert.ok([0, 1, 4].includes(notes[id].finger), id)
    assert.ok(existsSync(`public/stills/${id}.webp`), id)
  }
  assert.equal(TONIC, 50)
  assert.equal(KEY_NAME, '라장조')
})

test('곡: 마디마다 박이 맞고, 부르는 계이름이 가락을 라장조로 옮긴 것과 같다', () => {
  const sol = { 도: '레', 레: '미', 미: '파♯', 파: '솔', 솔: '라', 라: '시' }
  assert.equal(new Set(SONGS.map(s => s.id)).size, SONGS.length)
  for (const s of SONGS) {
    const r = read(s.id)
    assert.ok(s.origin.trim() && s.bpm > 0 && s.beats > 0, s.title)
    r.bars.forEach((sum, k) => assert.ok(Math.abs(sum - s.beats) < 1e-9, `${s.title}: ${k + 1}째 마디의 박이 ${sum}`))
    assert.equal(r.lines.length, s.lines.length)
    const words = s.lines.join(' ').replaceAll('|', ' ').trim().split(/\s+/).map(t => t.split(':')[0].replace('낮은', ''))
    assert.deepEqual(r.notes.map(x => notes[x.id].sol), words.map(w => sol[w]), s.title)
  }
})

test('곡: 읽을 수 없는 음과 쓰지 않는 음은 곡 이름과 그 글을 알려 준다', () => {
  const bad = line => () => S.readSong({ ...SONGS[0], lines: [line] })
  assert.throws(bad('미 레 도♭ 레'), /비행기: 읽을 수 없는 음이에요 \(도♭\)/)
  assert.throws(bad('미:0 레'), /읽을 수 없는 음이에요 \(미:0\)/)
  assert.throws(bad('시 도'), /비행기: 곡에 쓰는 운지에 없는 음이에요 \(시\)/)
})

test('곡: 크기, 쓰는 음, 줄 바꿈과 어려운 곳', () => {
  const facts = Object.fromEntries(SONGS.map(s => {
    const r = read(s.id), call = S.callIn(r)
    const cross = r.notes.filter((x, i) => i && notes[x.id].str !== notes[r.notes[i - 1].id].str).length
    return [s.id, [r.notes.length, r.bars.length, r.beats, S.notesOf(r).map(id => notes[id].abc).join(' '), cross, S.hardSpots(r).map(p => `${call(p.a)}·${call(p.b)} ${p.times}`).join(', ')]]
  }))
  assert.deepEqual(facts, {
    airplane: [25, 8, 32, 'D3 E3 F♯3 A3', 2, '파♯·라 2'],
    butterfly: [54, 16, 64, 'D3 E3 F♯3 G3 A3', 17, '라·파♯ 7, 솔·파♯ 7, 솔·미 3'],
    twinkle: [42, 12, 48, 'D3 E3 F♯3 G3 A3 B3', 8, '미·라 1, 솔·파♯ 4, 레·라 3'],
    ode: [30, 8, 32, 'D3 E3 F♯3 G3 A3', 4, '솔·파♯ 4'],
    arirang: [57, 16, 48, 'A2 B2 D3 E3 F♯3 A3', 11, '라(A3)·파♯ 1, 레·시 9, 레·라(A3) 1'],
  })
  assert.equal(S.spotText({ a: F3, b: A3 }), 'D현 ↔ G현')
})

test('재생 계획과 활 방향: 처음부터, 중간부터, 줄 되풀이, 어려운 곳', () => {
  const r = read('airplane'), whole = S.playPlan(r), mid = S.playPlan(r, { index: 3 }), line = S.playPlan(r, { index: 3, loop: true }), [spot] = S.hardSpots(r), two = S.playPlan(r, { index: 3, spot })
  assert.deepEqual([whole.list.length, whole.beats, whole.cycle, whole.first], [25, 32, false, 0])
  assert.deepEqual([mid.list.length, mid.beats, mid.first, mid.list[0].at], [22, 29, 3, 0])
  assert.equal(S.playPlan(r, { index: 24 }).first, 0, '마지막 음에서 시작하면 처음부터')
  assert.deepEqual([line.first, line.list.length, line.beats, line.cycle], [0, 7, 8, true])
  assert.deepEqual([two.list.map(q => q.at), two.beats, two.cycle, two.first], [[0, 2], 4, true, 3])
  assert.equal(S.strokeAt(whole, 25), null)
  assert.equal(S.strokeAt(whole, -1), null)
  assert.deepEqual([S.strokeAt(whole, 0).gap, S.strokeAt(whole, 7).at, S.strokeAt(whole, 7).gap, S.strokeAt(whole, 7).prev, S.strokeAt(whole, 24).end, S.strokeAt(whole, 23).end], [null, 8, 2, F3, true, false])
  assert.equal(S.strokeAt(line, 700).at, 800)
  // 곡의 첫 음이 내림활이고 번갈아 간다. 중간에서 시작해도 그 음의 방향은 같고, 음이 홀수 개인 줄은 바퀴마다 뒤집힌다
  assert.deepEqual([0, 1, 2, 24].map(n => S.strokeAt(whole, n).up), [false, true, false, false])
  assert.equal(S.strokeAt(mid, 0).up, S.strokeAt(whole, 3).up)
  assert.deepEqual([0, 6, 7, 13, 14].map(n => S.strokeAt(line, n).up), [false, false, true, true, false])
  assert.deepEqual([0, 1, 2, 3].map(n => S.strokeAt(two, n).up), [false, true, false, true])
  assert.equal(S.secondsPerBeat(100, 0.5), 1.2)
})

test('안내 문장', () => {
  const call = S.callIn(read('airplane')), ari = S.callIn(read('arirang')), say = S.preview
  assert.equal(say(F3, E3, call), '다음은 미예요. 검지만 남기고 나머지는 떼요.')
  assert.equal(say(E3, F3, call), '다음은 파♯이에요. 검지는 그대로 두고 새끼까지 눌러요.')
  assert.equal(say(E3, D3, call), '다음은 레예요. 검지를 떼고 개방현으로 울려요.')
  assert.equal(say(F3, D3, call), '다음은 레예요. 손가락을 모두 떼고 개방현으로 울려요.')
  assert.equal(say(D3, F3, call), '다음은 파♯이에요. D현을 새끼로 누르고 앞의 세 손가락으로 받쳐요.')
  assert.equal(say(F3, G3, call), '다음은 솔이에요. 손가락을 떼고 G현을 개방현으로 울려요.')
  assert.equal(say(D3, A2, ari), '다음은 라(A2)예요. A현으로 옮겨 개방현으로 울려요.')
  assert.equal(say(D3, A3, ari), '다음은 라(A3)예요. G현으로 옮겨 검지로 눌러요.')
  assert.equal(say(G3, B3, call), '다음은 시예요. G현을 새끼로 누르고 앞의 세 손가락으로 받쳐요.')
  assert.equal(say(E3, E3, call), '다음도 미예요. 왼손은 그대로 두고 한 번 더 뜯어요.')
  assert.equal(say(E3, E3, call, true), '다음도 미예요. 왼손은 그대로 두고 활만 바꿔 그어요.')
  assert.equal(say(B2, undefined, ari), '마지막 음이에요.')
  assert.equal(S.countText(F3, call, false), '곧 시작해요. 첫 음은 파♯이에요. D현을 새끼로 짚고 기다려요.')
  assert.equal(S.countText(A2, ari, true), '곧 시작해요. 첫 음은 라(A2)예요. 왼손은 떼고 A현을 준비해요. 내림활로 시작해요.')
  assert.match(S.countText(E3, call, true, true), /올림활로 시작해요\.$/)
  assert.equal(S.spotIntro({ a: F3, b: A3 }, call), '파♯과 라를 두 박씩 오가요. D현과 G현을 바꿔 가며 연주해요.')
  assert.equal(S.finished(0.5), '끝까지 했어요. 다음에는 70%로 해 보세요.')
  assert.equal(S.finished(1), '제 빠르기로 끝까지 했어요.')
})
