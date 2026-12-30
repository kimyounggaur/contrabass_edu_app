const openStrings = [43, 38, 33, 28] // G2, D2, A1, E1 (실음)
const clamp = (n, min, max) => Math.min(max, Math.max(min, n))

// Web Audio가 없는 환경에서만 같은 계산 결과를 모노 PCM WAV로 재생한다.
export function asWav(samples, rate) {
  const file=new ArrayBuffer(44+samples.length*2)
  const data=new DataView(file)
  function label(at, text) {
    for(let i=0;i<text.length;i++) data.setUint8(at+i,text.charCodeAt(i))
  }
  label(0,'RIFF')
  data.setUint32(4,file.byteLength-8,true)
  label(8,'WAVEfmt ')
  data.setUint32(16,16,true)
  data.setUint16(20,1,true)
  data.setUint16(22,1,true)
  data.setUint32(24,rate,true)
  data.setUint32(28,rate*2,true)
  data.setUint16(32,2,true)
  data.setUint16(34,16,true)
  label(36,'data')
  data.setUint32(40,file.byteLength-44,true)
  samples.forEach((sample,i)=>data.setInt16(44+i*2, Math.round(clamp(sample,-1,1)*32767),true))
  return new Blob([file],{type:'audio/wav'})
}

/** 한 음씩 연주한다. 느리게 재생해도 음높이가 바뀌지 않는다. */
export class BassAudio {
  constructor() {
    this.volume = 1
    this.turn = 0
    this.voices = new Set()
    this.cache = new Map()
    this.speaker = globalThis.matchMedia?.('(pointer: coarse)').matches ? 1 : 0
    // 음향 모델만 미리 준비한다. AudioContext는 첫 사용자 동작을 기다린다.
    try {
      this.worker = new Worker(new URL('./audio/worker.js', import.meta.url), { type: 'module' })
      this.worker.onerror = () => this.disableWorker()
      this.worker.postMessage({ speaker: this.speaker })
    } catch {
      this.disableWorker()
    }
  }

  disableWorker() {
    this.worker?.terminate()
    this.worker = null
    this.retry?.()
  }

  /** 첫 클릭이나 키 입력 안에서 직접 호출한다. */
  unlock() {
    try {
      if (!this.context) {
        const Context = globalThis.AudioContext || globalThis.webkitAudioContext
        if (!Context) {
          this.player ??= new Audio()
          this.player.volume=this.volume
          return !!this.player.canPlayType('audio/wav')
        }
        this.context = new Context({ latencyHint: 'interactive' })
        this.master = this.context.createGain()
        this.master.gain.value = this.volume
        this.master.connect(this.context.destination)
      }
      if (this.context.state !== 'running') this.context.resume().catch(() => {})
      return true
    } catch {
      return false
    }
  }

  setVolume(value) {
    this.volume = clamp(value, 0, 1)
    if(this.player) this.player.volume = this.volume
    this.master?.gain.setTargetAtTime(this.volume, this.context.currentTime, 0.012)
  }

  stop() {
    this.turn++
    if(this.mediaURL) {
      this.player.pause()
      URL.revokeObjectURL(this.mediaURL)
      this.mediaURL=null
    }
    for (const { source, gain, start } of this.voices) {
      const now = this.context.currentTime
      if (start >= now) {
        source.stop(now)
        continue
      }
      gain.setValueAtTime(1, now)
      gain.linearRampToValueAtTime(0, now + 0.035)
      source.stop(now + 0.04)
    }
    this.voices.clear()
  }

  async compute(job) {
    if (this.worker) {
      const result = await new Promise(resolve => {
        const timeout = setTimeout(() => this.disableWorker(), 3500)
        const done = value => {
          clearTimeout(timeout)
          this.retry = null
          resolve(value)
        }
        this.retry = () => done(null)
        this.worker.onmessage = ({ data }) => done(data)
        this.worker.postMessage(job)
      })
      if (result) return result
    }
    // 모듈 워커를 지원하지 않는 브라우저에서도 같은 음을 계산한다.
    const { renderVoice } = await import('./audio/voice.js')
    return renderVoice(job)
  }

  async sound(job, turn) {
    const key = JSON.stringify(job)
    if (this.cache.has(key)) return this.cache.get(key)
    // 빠르게 건너뛴 계이름은 계산 차례가 오기 전에 취소한다.
    if (this.pending) await this.pending
    if (this.turn !== turn) return
    if (this.cache.has(key)) return this.cache.get(key)
    try {
      this.pending = this.compute(job)
      const { wave, rate, lead } = await this.pending
      const buffer = this.context ? this.context.createBuffer(1, wave.length, rate) : asWav(wave,rate)
      if(this.context) buffer.copyToChannel(wave, 0)
      const sound = { buffer, lead }
      this.cache.set(key, sound)
      if (this.cache.size > 16) this.cache.delete(this.cache.keys().next().value)
      return sound
    } finally {
      this.pending = null
    }
  }

  schedule({ buffer, lead }, onset) {
    const source = this.context.createBufferSource()
    source.buffer = buffer
    const envelope = this.context.createGain()
    source.connect(envelope).connect(this.master)
    const start = Math.max(this.context.currentTime, onset - lead)
    const voice = { source, gain: envelope.gain, start }
    this.voices.add(voice)
    source.onended = () => this.voices.delete(voice)
    source.start(start)
  }

  /**
   * midi는 실음, semi는 개방현부터의 반음 수. 12반음에 free를 주면 하모닉스.
   * delay는 지금부터 발음까지의 실제 밀리초. 속도 보정은 호출하는 쪽에서 한다.
   * arco는 기본 1.7초 내림활, both를 켜면 1.95초 뒤에 올림활도 이어진다.
   */
  async play({ midi, semi, free = false, technique = 'pizz', delay = 0, speed = 1,
               seconds = 1.7, up = false, both = false }) {
    this.stop()
    if (!this.unlock() || !Number.isInteger(midi) || midi < 28) return false
    const turn = this.turn
    const onset = (this.context?.currentTime ?? 0) + Math.max(0, delay) / 1000
    if (!openStrings.includes(midi - semi)) semi = midi - openStrings.find(open => open <= midi)
    const note = { midi, semi, free: !semi || Boolean(free) }
    const bowed = technique === 'arco'
    if (!(speed > 0)) speed = 1
    const duration = bowed ? clamp(seconds / speed, 0.2, 7) : 0
    const job = { speaker: this.speaker, note, seconds: duration, up }
    try {
      const first = await this.sound(job, turn)
      if (turn !== this.turn) return false
      if(this.player) {
        if(delay>0) await new Promise(resolve=>setTimeout(resolve,delay))
        if(turn!==this.turn) return false
        this.player.src = this.mediaURL = URL.createObjectURL(first.buffer)
        // 일부 뷰어는 canPlayType을 제공해도 실제 디코더가 없다.
        let timer
        const playing=await Promise.race([
          this.player.play().then(()=>true,()=>false),
          new Promise(resolve=>{ timer=setTimeout(()=>resolve(false),1500) })
        ])
        clearTimeout(timer)
        if(!playing && this.turn===turn) this.stop()
        return playing
      }
      this.schedule(first, onset)
      if (bowed && both) {
        const second = await this.sound({ ...job, up: !up }, turn)
        if (turn !== this.turn) return false
        this.schedule(second, onset + (seconds + 0.25) / speed)
      }
      return true
    } catch (error) {
      console.warn('콘트라베이스 소리를 재생할 수 없습니다.', error)
      return false
    }
  }
}
