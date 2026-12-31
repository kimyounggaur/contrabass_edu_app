// 곡의 소리: 앱의 합성음(audio.js)에 곡에 쓸 소리를 미리 만들게 하고, 정한 때에 맡긴다.
// audio.js의 play()는 한 번에 한 음만 내고 때를 정할 수 없어서 곡에는 쓰지 않는다. 계산하는 워커와 소리판, 소리 크기는 함께 쓴다.
import { notes } from './notes.js'

export const BOW_EARLY = 0.06   // 활 소리는 이만큼 먼저 맡긴다(초). 줄이 울리기 시작하는 데 걸리는 때
export const BOW_OVER = 0.1     // 활 소리는 이만큼 길게 만들어 다음 음과 겹친다(초). 활을 바꿀 때 소리가 비지 않게 한다
export const BOW_MIN = 1.3      // 활 소리는 이보다 짧게 만들지 않고 도중에 줄인다(초). 합성 엔진은 짧게 만들수록 소리를 키워서(0.4초면 10~16dB) 음마다 크기가 달라진다
const LAST = 1.2                // 뜯은 마지막 음이 더 울리는 때(초)
const KEEP = 96                 // 만들어 둔 소리를 이만큼까지 남긴다

/** 음 하나를 만드는 부탁. bowed: 활, sec: 음의 길이(초), up: 올림활, end: 마지막 음 */
export function jobOf({ id, sec, up = false, end = false }, bowed, speaker) {
  const { midi, semi, finger } = notes[id]
  return { speaker, note: { midi, semi, free: !finger }, seconds: bowed ? Number(Math.max(BOW_MIN, sec + (end ? 0 : BOW_OVER)).toFixed(3)) : 0, up: bowed && up }
}

/** sound: audio.js의 BassAudio */
export function makeTones(sound) {
  const kept = new Map(), playing = new Set()
  let turn = 0, live = null
  const keyOf = job => JSON.stringify(job)

  /** 소리를 하나 만든다. 앱의 다른 소리를 만드는 중이면 기다린다 */
  async function make(job, mine) {
    while (sound.pending) await sound.pending.catch(() => {})
    if (mine !== turn) return
    sound.pending = sound.compute(job)
    try {
      const { wave, rate, lead } = await sound.pending
      const buffer = sound.context.createBuffer(1, wave.length, rate)
      buffer.copyToChannel(wave, 0)
      kept.set(keyOf(job), { buffer, lead })
      if (kept.size > KEEP) kept.delete(kept.keys().next().value)
    } finally {
      sound.pending = null
    }
  }
  function add(source, gain, start) {
    const voice = { source, gain, start }
    playing.add(voice)
    source.onended = () => { playing.delete(voice); source.disconnect(); gain.disconnect() }
  }

  return {
    /** 소리판을 깨운다. 사람이 누른 그 자리에서 불러야 휴대폰이 소리를 허락한다. 때를 정할 수 있는 소리판이 없으면 false */
    wake: () => sound.unlock() && Boolean(sound.context),
    get live() { return sound.context?.state === 'running' },
    get time() { return sound.context.currentTime },
    /** 맡긴 소리가 귀에 닿기까지 늦는 때(초) */
    get late() { const v = sound.context?.outputLatency; return v > 0 ? Math.min(v, 0.25) : 0.05 },
    has: (tone, bowed) => kept.has(keyOf(jobOf(tone, bowed, sound.speaker))),

    /** 쓸 소리를 차례로 만든다. 다른 부탁이 오거나 hush(true)를 부르면 그만둔다. 다 만들면 true */
    async prepare(tones, bowed) {
      const mine = ++turn
      try {
        for (const tone of tones) {
          const job = jobOf(tone, bowed, sound.speaker), key = keyOf(job)
          if (kept.has(key)) { const v = kept.get(key); kept.delete(key); kept.set(key, v); continue }
          await make(job, mine)
          if (mine !== turn) return false
        }
        return true
      } catch (error) {
        console.warn('곡의 소리를 만들 수 없습니다.', error)
        return false
      }
    },

    /** 음 하나를 at(소리판의 시각)에 맡긴다. 아직 만들지 못한 소리이면 false */
    play(tone, bowed, at, loud = 1) {
      const sound_ = kept.get(keyOf(jobOf(tone, bowed, sound.speaker)))
      if (!sound_) return false
      const { context, master } = sound, source = context.createBufferSource(), gain = context.createGain()
      const start = Math.max(context.currentTime, at - (bowed ? BOW_EARLY : sound_.lead))
      let stop = at + tone.sec, fade = tone.end ? LAST : 0.07 // 뜯은 음은 다음 음이 날 때 멎는다
      if (bowed && tone.sec + BOW_OVER > BOW_MIN) fade = 0.4 // 활 소리는 스스로 잦아든다
      else if (bowed) { stop -= 0.06; fade = 0.12 }
      source.buffer = sound_.buffer
      gain.gain.setValueAtTime(loud, start)
      gain.gain.setValueAtTime(loud, stop)
      gain.gain.linearRampToValueAtTime(0, stop + fade)
      source.connect(gain).connect(master)
      source.start(start)
      source.stop(stop + fade + 0.02)
      add(source, gain, start)
      return true
    },

    /** 예비 박의 딱 소리. first: 첫 박 */
    click(at, first) {
      const { context, master } = sound, source = context.createOscillator(), gain = context.createGain()
      source.frequency.value = first ? 1800 : 1300
      gain.gain.setValueAtTime(0.0001, at)
      gain.gain.exponentialRampToValueAtTime(0.16, at + 0.004)
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.08)
      source.connect(gain).connect(master)
      source.start(at)
      source.stop(at + 0.09)
      add(source, gain, at)
    },

    /** 나고 있거나 맡겨 둔 소리를 모두 멈춘다. all: 만들던 소리도 그만둔다 */
    hush(all = false) {
      if (all) turn++
      for (const { source, gain, start } of playing) {
        const now = sound.context.currentTime
        if (start > now) { source.stop(now); continue }
        gain.gain.cancelScheduledValues(now)
        gain.gain.setTargetAtTime(0, now, 0.015)
        source.stop(now + 0.08)
      }
      playing.clear()
    },
  }
}
