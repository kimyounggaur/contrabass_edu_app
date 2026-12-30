import { renderVoice } from './voice.js'

self.onmessage = ({ data }) => {
  const sound = renderVoice(data)
  if (sound) self.postMessage(sound, [sound.wave.buffer])
}
