import data from './fingerings.json' with { type: 'json' }

export const fingerNames = ['개방현','검지','중지','약지','새끼손가락']
export const positions = {
  '':'개방현', half:'하프 포지션', p1:'제1포지션', p2:'제2포지션', p2h:'제2–3 중간', p3:'제3포지션', p3h:'제3–4 중간', p4:'제4포지션', p5:'제5포지션', p5h:'제5–6 중간', p6:'제6포지션', p6h:'제6–7 중간', p7:'제7포지션', ext:'엄지 포지션'
}
const sol = '도 도♯ 레 레♯ 미 파 파♯ 솔 솔♯ 라 라♯ 시'.split(' ')
const chromatic = 'C C♯ D D♯ E F F♯ G G♯ A A♯ B'.split(' ')
export const pitch = midi => chromatic[midi % 12] + (Math.floor(midi / 12) - 1)
export const listenPitch = midi => (440 * 2 ** ((midi - 69) / 12)).toFixed(1)
export const groups = {
  low: { label:'낮은 계이름', key:'Ctrl', notes:[60, 62, 64, 65, 67, 69, 71, 72] },
  high: { label:'높은 계이름', key:'Shift', notes:[72, 74, 76, 77, 79] },
  sharp: { label:'반음', key:'Alt', notes:[61, 63, 66, 68, 70] },
}
const upperFingers = [2,2,3,1,1,2,1,2,2,3]
const thumbSemis = [12,12,12,16,17,17,19,19,19,19]
upperFingers.forEach((finger, i) => {
  const semi = i+15
  const thumb = pitch(43 + thumbSemis[i]+12)
  data['G-ext-'+semi] = {
    midi:43+semi, str:'G', pos:'ext', finger, semi,
    thumb:'엄지를 G현의 '+thumb+' 자리에 가볍게 얹어요.',
    left:'엄지로 위치를 잡은 뒤 '+fingerNames[finger]+' 끝으로 G현을 눌러요.',
    right:'검지로 브리지에 가까운 곳에서 가볍게 뜯어요.'
  }
})
export const notes = {}
for (const [id, n] of Object.entries(data)) {
  const written = n.midi+12
  notes[id] = {
    ...n, id, written, abc:pitch(written), sol:sol[written%12], sounding:pitch(n.midi),
    harmonic:id.endsWith('-harm'), posName:positions[n.pos],
    fingerName:fingerNames[n.finger], number:'GDAE'.indexOf(n.str)+1,
  }
}
const models = ['G-p3-1','G-p3-2','G-p3-4','G-p4-2','G-p5-2','G-p5-4','G-p6-2','G-p7-1','G-p7-2','G-p7-3']
export function getNote(written) {
  return notes[models[written-60] || 'G-ext-'+(written-55)]
}
export function hint(n, view, prefs) {
  if (view==='right') {
    if (prefs.mode==='pluck') return '오른손 검지로 '+n.str+'현을 옆으로 당겼다가 놓아요.'
    return '활털을 '+n.str+'현에 얹고 브리지와 나란히 그어요.'
  }
  if (n.harmonic) return '약지를 줄에 가볍게 대기만 해요.'
  if (n.pos==='ext' || view==='thumb') return n.thumb
  return [
    '왼손은 줄에서 떼고 '+n.str+'현을 울려요.',
    '검지 끝을 둥글게 세워 '+n.str+'현을 눌러요.',
    '검지로 받치고 중지로 '+n.str+'현을 눌러요.',
    '약지로 '+n.str+'현을 누르고 검지와 중지로 받쳐요.',
    '앞의 세 손가락으로 새끼손가락을 받쳐요.'
  ][n.finger]
}
export function keyboardChoice(event, active) {
  const { code, metaKey, ctrlKey, shiftKey, altKey } = event
  if (metaKey || [ctrlKey, shiftKey, altKey].filter(Boolean).length>1) return
  const index = Number(/^(?:Digit|Numpad)([1-8])$/.exec(code)?.[1])-1
  const group = ctrlKey ? 'low' : shiftKey ? 'high' : altKey ? 'sharp' : active
  if (groups[group]?.notes[index]) return { group, index }
}

// 계이름의 오선 위치는 임시표와 무관하다. C4 이상은 높은음자리표, 그 아래는 낮은음자리표를 쓴다.
export function staff(note) {
  const { abc, written } = note
  const bass = written < 60
  const step = 'CDEFGAB'.indexOf(abc[0]) + 7 * (Math.floor(written/12) - 5)
  const y = (bass ? 12 : 72) - step*5
  const stem = y < 42 ? 'M89 '+y+'v33' : 'M101 '+y+'v-33'
  const clef = bass ?
    '<path fill="currentColor" d="M9 36C7 18 41 14 40 36Q40 51 9 63Q34 48 33 34C33 19 15 20 12 32C22 26 26 41 15 42Q9 42 9 36"/><circle cx="46" cy="27" r="2.5"/><circle cx="46" cy="37" r="2.5"/>' :
    '<g transform="translate(1,2)" fill="currentColor"><path fill-rule="evenodd" d="M28 0C34 6 35 16 31 24C27 33 12 38 12 49C12 67 39 66 39 51C39 40 23 41 23 50Q23 55 28 57Q18 56 18 48C18 33 44 31 44 49C44 69 8 70 8 48C8 32 31 23 30 11Q30 7 27 9C21 14 24 24 26 35L33 70C36 84 14 85 15 73C16 65 27 69 24 75Q23 78 20 78C26 82 33 77 31 70L23 29Q18 10 28 0Z"/></g>'
  const accidental = abc.includes('♯') ? '<g stroke="var(--blue)" transform="translate(72,'+y+')"><path stroke-width="1.4" d="M0 -12V14M6 -14V12"/><path stroke-width="3" d="M-3 -2l12 -4M-3 6l12 -4"/></g>' : ''
  const ledger = []
  for (let l=72;l<=y;l+=10) ledger.push(l)
  for (let l=12;l>=y;l-=10) ledger.push(l)
  return `<svg viewBox="0 0 148 88" role="img" aria-label="${bass?'낮은':'높은'}음자리표, 기보음 ${abc}">
    <path stroke="#707d92" stroke-width="1.15" d="M1 22H147M1 32H147M1 42H147M1 52H147M1 62H147"/>
    ${clef}${accidental}
    ${ledger.map(l => '<path stroke="currentColor" stroke-width="1.6" d="M82 '+l+'h26"/>').join('')}
    <g fill="var(--blue)" stroke="var(--blue)"><path stroke-width="2" d="${stem}"/><ellipse cx="95" cy="${y}" rx="6.8" ry="4.8" transform="rotate(-21 95 ${y})"/></g></svg>`
}
