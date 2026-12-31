import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css'
import './style.css'
import './responsive.css'
import { $, $$, paintIcons, pressed, toast, icon } from './ui.js'
import { getNote, notes, groups, keyboardChoice, listenPitch, staff, hint } from './notes.js'
import { BassAudio } from './audio.js'
import { makeViewer } from './viewer.js'
import { setupDialogs } from './dialogs.js'
import { makeSongs } from './song.js'

paintIcons()
const saved = (()=>{ try { return JSON.parse(localStorage.getItem('bassPrefs')) } catch { return null } })()
const prefs = { speed:1, volume:.84, muted:false, bow:'fr', mode:'pluck', marker:true, ghost:false,
  reduce:matchMedia('(prefers-reduced-motion: reduce)').matches, ...saved }
const sound = new BassAudio()
const state = { group:'low', index:0, note:getNote(60), view:'left', playing:false, auto:false }
let nextTimer, stopTimer, active = false
const viewer = makeViewer(state, prefs, onSound, updateTip)
const songs = makeSongs({ state, prefs, sound, viewer, stop, render })
const dialog = setupDialogs({ state, prefs, save, select, sound, stop:()=>songs.on?songs.pause():stop(), viewer })
function updateTip() {
  $('#advice span').textContent=hint(state.note,state.view,prefs)
}

function save() {
  try { localStorage.setItem('bassPrefs',JSON.stringify(prefs)) } catch {}
  sound.setVolume(prefs.muted ? 0 : prefs.volume)
  $('#mute').innerHTML = icon(prefs.muted?'VolumeX':'Volume2')
  $('#mute').setAttribute('aria-label',prefs.muted?'소리 켜기':'음소거')
  $('#mute').title=$('#mute').ariaLabel
  $('#speed select').value = String(prefs.speed)
  $('#speed span').textContent = $('#speed select').selectedOptions[0].textContent
  viewer.apply()
}
function updatePlay() {
  const play = state.playing ? icon('Square')+'정지' : icon('Play')+'연주 듣기'
  $('#play').innerHTML = play
  $('#widePlay').innerHTML = play + ' · ' + state.note.abc
  $('#auto').innerHTML = state.auto ? icon('Square')+'연속 재생 정지' : icon('ListMusic')+'연속 재생'
  $('#auto').setAttribute('aria-pressed', String(state.auto))
  $('main').classList.toggle('playing',state.playing)
}
function render() {
  const {note:n, index, group} = state
  const {key, notes:range} = groups[group]
  $('#shortcut').innerHTML = index < 0 ? '운지표' : '<kbd>'+key+'</kbd> + <kbd>'+(index+1)+'</kbd>'
  $('#sol').textContent = n.sol
  $('#abc').textContent = n.abc
  $('#sounding').textContent = n.sounding
  $('#hz').textContent = listenPitch(n.midi)+' Hz'
  $('#score').innerHTML = staff(n)
  $('#string').innerHTML = n.str+'현 <span>('+n.number+'번 줄)</span>'
  $('#position').textContent = n.posName + (n.pos==='ext'?' 예시':'')
  $('#finger').innerHTML = n.finger ? '<em>'+n.finger+'</em>'+n.fingerName+(n.harmonic?' · 하모닉스':'') : n.fingerName
  updateTip()
  pressed('[data-mode]',el=>el.dataset.mode===prefs.mode)
  pressed('[data-group]',el=>el.dataset.group===group)
  if ($('#keys').dataset.bank!==group) {
    $('#keys').dataset.bank=group
    $('#keys').innerHTML = range.map((written,i)=>{
      const n = getNote(written)
      return `<button class="key" data-index="${i}" aria-label="${n.sol} ${n.abc}, ${key} + ${i+1}" aria-keyshortcuts="${key==='Ctrl'?'Control':key}+${i+1}">
       <b>${n.sol}</b><span>${n.abc}</span><small>${i+1}</small></button>`
    }).join('')
  }
  pressed('.key', el=>Number(el.dataset.index)===index)
  updatePlay()
}

function stop() {
  clearTimeout(nextTimer); clearTimeout(stopTimer)
  active = state.playing = state.auto = false
  sound.stop()
  viewer.stop()
  updatePlay()
}
function onSound(id, up=false) {
  if (!active || id!==state.note.id) return
  active=false
  const n=state.note
  if (!prefs.muted) sound.play({ ...n, free:n.harmonic || !n.semi, technique:prefs.mode==='pluck'?'pizz':'arco', speed:prefs.speed, up }).then(ok => {
    if (!ok && state.playing && id===state.note.id && !prefs.muted && !sound.context) toast('이 브라우저에서는 소리를 켤 수 없어요.')
  })
  clearTimeout(stopTimer)
  if (state.auto && state.index+1<groups[state.group].notes.length) {
    nextTimer=setTimeout(()=>choose(state.group,state.index+1,true), (prefs.mode==='bow'?1800:1180)/prefs.speed)
  } else {
    stopTimer=setTimeout(()=>{state.playing=state.auto=false;updatePlay()},prefs.mode==='bow'?1900/prefs.speed:2400)
  }
}
function play() {
  sound.unlock()
  clearTimeout(nextTimer); clearTimeout(stopTimer)
  active = state.playing = true
  updatePlay()
  viewer.play(state.note)
}
function choose(group, index, auto=false) {
  const n=getNote(groups[group].notes[index])
  if (!n) return
  Object.assign(state,{group,index,note:n,auto})
  render()
  play()
}
function select(id) {
  songs.leave(true)
  const n=notes[id]
  const group=[state.group,...Object.keys(groups)].find(g=>groups[g].notes.includes(n.written)) || state.group
  Object.assign(state,{group, note:n, index:groups[group].notes.indexOf(n.written),auto:false})
  render()
  play()
}
function step(d) {
  if (songs.on) { songs.step(d); return }
  const len=groups[state.group].notes.length
  choose(state.group,(Math.max(0,state.index)+d+len)%len)
}
function setMode(mode) {
  const changed=prefs.mode!==mode
  prefs.mode=mode
  save()
  render()
  if (changed && state.view!=='whole') viewer.setView('right')
  state.auto=false
  play()
}
function togglePlay() {
  if (songs.on) { songs.wide(); return }
  if (state.playing) stop()
  else play()
}
$('#play').onclick = $('#widePlay').onclick = togglePlay
$('#auto').onclick = ()=>state.auto ? stop() : choose(state.group,0,true)
$('#keys').onclick = e=>{const k=e.target.closest('.key'); if (k) choose(state.group,+k.dataset.index)}
$$('[data-step]').forEach(el=>el.onclick=()=>step(+el.dataset.step))
$$('[data-mode]').forEach(el=>el.onclick=()=>setMode(el.dataset.mode))
$$('[data-group]').forEach(el=>el.onclick=()=>choose(el.dataset.group,0))
$$('[data-open]').forEach(el=>el.onclick=()=>dialog.open(el.dataset.open))
$('#home').onclick=()=>{ songs.leave(); viewer.setView('left'); window.scrollTo({ top:0, behavior:'smooth' }) }
$('#songs').onclick=()=>songs.enter()
$('#mute').onclick=()=>{
  prefs.muted=!prefs.muted
  if (!prefs.muted && !prefs.volume) prefs.volume=.84
  save()
  toast(prefs.muted?'소리를 껐어요.':'소리를 켰어요.')
}
$('#speed select').onchange=e=>{
  const auto=state.auto
  prefs.speed=+e.target.value
  save()
  e.target.blur()
  if(state.playing){stop();state.auto=auto;play()}
}
document.addEventListener('keydown',e=>{
  if ($('dialog').open || e.isComposing || e.target.matches('input,textarea,select,[contenteditable=true]')) return
  if (songs.key(e)) return
  const key=keyboardChoice(e,state.group)
  if (key) {
    e.preventDefault()
    if(!e.repeat) choose(key.group,key.index)
    return
  }
  if (e.altKey||e.ctrlKey||e.metaKey||e.shiftKey) return
  if (e.key==='Escape') {
    if (viewer.expanded()) viewer.expand(false)
    else stop()
  } else if(e.code==='Space' && !e.target.matches('button:focus-visible')){
    e.preventDefault()
    if(!e.repeat) togglePlay()
  } else if(['ArrowLeft','ArrowRight'].includes(e.key)) {
    e.preventDefault()
    step(e.key==='ArrowLeft'?-1:1)
  }
})
document.addEventListener('visibilitychange',()=>{
  if(document.hidden) songs.pause()
  if(document.hidden && state.playing) stop()
})
$$('button[aria-label]').forEach(el=>{if(!el.title) el.title=el.ariaLabel})
save()
render()
viewer.init()

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js').catch(error=>{
    console.warn('오프라인 저장을 시작할 수 없어요.',error)
  }))
}
