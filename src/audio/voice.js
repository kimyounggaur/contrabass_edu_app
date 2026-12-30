// 사용자 제공 '콘트라베이스 합성음 엔진'의 줄 떨림과 몸통 응답을 재사용한다.
import { createSynth } from './basssynth.js'

let synth

export function renderVoice({ speaker, note, seconds, up }) {
  if (synth?.speaker !== speaker) {
    synth = createSynth({ rate: speaker ? 32000 : 44100, speaker })
  }
  if (!note) return synth.warm()
  if (seconds) return synth.bow(note, { seconds, up })
  return synth.pluck(note)
}
