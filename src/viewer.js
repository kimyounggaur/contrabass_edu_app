import { $, $$, icon, pressed } from './ui.js'
import { notes } from './notes.js'

export function makeViewer(state, prefs, onSound, updateTip) {
  let stage, failed=false, pending=false, generation=0
  const root = $('.stage')
  const wrap = $('.canvas-wrap')
  const callouts = $('.callouts')
  const canvas = $('#bass')
  const still = $('#still')
  const points = fetch('./stills/points.json').then(r=>r.json()).catch(()=>({}))
  const mode = ()=>(state.tech||prefs.mode)==='pluck'?'pluck':prefs.bow // state.tech: 곡 연습에서 고른 주법
  const hooks = {} // 곡 연습이 넣는다. frame(): 한 번 그린 뒤, ready(): 3D가 열린 뒤
  const modelView = ()=>state.view==='right' && stage?.bowing()?'hold':state.view
  const expanded = ()=>root.classList.contains('large')
  function expand(value) {
    root.classList.toggle('large',value)
    document.body.classList.toggle('watching',value)
    $('#expand').innerHTML = icon(value?'Minimize':'Maximize')
    $('#expand').ariaLabel = $('#expand').title = value?'화면 작게 보기':'화면 크게 보기'
  }
  function setView(name, instant=false) {
    if (!stage && name==='thumb') name='left'
    state.view=name
    updateTip()
    pressed('[data-view]', el=>el.dataset.view===(name==='thumb'?'left':name))
    if(stage) stage.setView(modelView(),{instant})
    else preview()
  }
  $('#expand').onclick=()=>expand(!expanded())
  $$('[data-view]').forEach(el=>el.onclick=()=>setView(el.dataset.view))
  $$('[data-action]').forEach(el=>el.onclick=()=>{
    const a=el.dataset.action
    if(a==='reset') setView(state.view)
    else stage?.zoom(a==='in'?.8:1.25)
  })

  function marker(x,y) {
    const note=state.note
    callouts.hidden=!prefs.marker || state.view!=='left' || x<10 || x>wrap.clientWidth-8 || y<8 || y>wrap.clientHeight-8
    if(callouts.hidden) return
    callouts.style.left=x+'px'
    callouts.style.top=y+'px'
    if (callouts.dataset.id!==note.id) {
      callouts.dataset.id=note.id
      callouts.innerHTML='<span class="dot"></span><div class="wire"></div><div class="tag"><em>'+note.finger+'</em>'+note.fingerName+'</div>'
    }
    callouts.classList.toggle('reverse', x<callouts.querySelector('.tag').offsetWidth + (innerWidth<=720?65:105))
    callouts.classList.toggle('lower', y<(innerWidth<=720?87:132))
  }

  function frame(camera, model, data) {
    if(stage) hooks.frame?.()
    const n=data.notes[model.note]
    if(!stage || !n || model.move || model.fly || state.note.id!==model.note) {callouts.hidden=true;return}
    const line=data.strings[n.string]
    const v=camera.position.clone().set(...line.a)
    if(n.stops.length) v.set(...n.stops.at(-1))
    else v.lerp(v.clone().set(...line.b),(n.node||85)/-line.b[1])
    const p=v.multiplyScalar(.001).project(camera)
    marker((p.x+1)*wrap.clientWidth/2,(1-p.y)*wrap.clientHeight/2)
    still.hidden=true
    $('#loading').hidden=true
    root.dataset.ready='true'
  }

  async function preview() {
    const {note:n,view}=state
    const key=view==='whole'?'whole':view==='right'?mode()+'-'+n.str:n.id
    still.hidden=false
    still.classList.toggle('whole',view==='whole')
    still.src='./stills/'+key+'.webp'
    still.alt=n.sol+' '+n.abc+' 운지 예시'
    callouts.hidden=true
    const point=(await points)[n.id]
    if(!point || stage || view!=='left' || n!==state.note || view!==state.view) return
    const w=wrap.clientWidth,h=wrap.clientHeight
    const width=Math.max(w,1.6*h)
    marker(w/2+width*(point[0]-.5),h/2+width/1.6*(point[1]-.5))
  }
  new ResizeObserver(()=>{if(!stage) preview()}).observe(wrap)
  function apply() {
    if(!stage) {preview();return}
    stage.state.speed=prefs.speed
    stage.setCalm(prefs.reduce)
    if(stage.state.ghost!==prefs.ghost) stage.setGhost(prefs.ghost)
    stage.wake()
  }
  function fallback(error) {
    if(failed) return
    console.warn('3D 모형 대신 운지 사진을 표시합니다.',error)
    failed=true
    stage=null
    root.dataset.ready='still'
    $('#loading').hidden=true
    $('.zoom').hidden=true
    $('.drag').textContent='정지 화면'
    preview()
    if(pending || state.playing) onSound(state.note.id)
  }
  canvas.addEventListener('webglcontextlost',()=>fallback('WebGL context lost'))
  async function init() {
    try {
      const url=new URL('./model/stage.js', document.baseURI)
      const {createStage}=await import(/* @vite-ignore */url.href)
      const obj=await createStage(canvas,{
        onFrame:frame,
        onPluck:id=>onSound(id),
        onBow:id=>onSound(id, stage.arco.way<0),
      })
      await obj.learnRest()
      obj.setNote(state.note.id,{instant:true,quiet:true})
      stage=obj
      apply()
      setView(state.view,true)
      if(mode()!=='pluck') await syncHand()
      if(pending) play(state.note)
      hooks.ready?.()
    } catch(e) {
      fallback(e)
    }
  }
  async function syncHand() {
    if(!stage) { preview();return }
    try {
      const changed=stage.state.right!==mode()
      await stage.setHand(mode(),true)
      if(changed) setView(state.view)
    } catch(error) {fallback(error)}
  }
  async function play(n) {
    const turn=++generation
    if(!stage){
      preview()
      pending=!failed
      if(failed) onSound(n.id)
      return
    }
    pending=false
    await syncHand()
    if(turn!==generation || !stage) return
    stage.setNote(n.id)
  }
  function stop() {
    generation++
    pending=false
    if(stage) stage.setNote(state.note.id,{instant:true,quiet:true})
  }
  /** 소리 없이 표식과 정지 그림의 음만 바꾼다 */
  function show(id) {
    state.note=notes[id]
    if(!stage) preview()
  }
  const fits = ()=>!stage || stage.state.right===mode()
  return {init,apply,play,stop,setView,expand,expanded,syncHand,show,fits,hooks,get stage(){return stage}}
}
