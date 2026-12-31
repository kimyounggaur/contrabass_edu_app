import { $, $$, icon, pressed } from './ui.js'
import { notes, groups, staff, getNote } from './notes.js'
import './dialogs.css'

const all = Object.values(notes)
const shuffle = items => {
  const result = items.slice()
  for (let i=result.length-1; i>0; --i) {
    const r=Math.floor(Math.random()*(i+1))
    ;[result[i],result[r]]=[result[r],result[i]]
  }
  return result
}
const sources = '<a href="./model/LICENSES.txt" target="_blank" rel="noopener">3D 모델과 라이선스</a>'
const extra = '<p class="notice">'+icon('Info')+'기보 A♯4 이상은 손 관절과 지판 치수로 계산한 엄지 포지션 예시예요. 실제로 짚는 위치는 선생님과 확인해 주세요.</p>'
const titles = {chart:'운지표', quiz:'계이름 퀴즈', settings:'환경 설정', help:'사용법', guidance:'연주 방법'}
const nameOf = n => n.str + '현 · ' + n.posName + (n.finger?' · '+n.finger+'번 '+n.fingerName:'') + (n.harmonic?' · 하모닉스':'')
const fingerButton = (n, current) => `<button class="alt-finger" data-note="${n.id}" aria-pressed="${current.id===n.id}">${nameOf(n)}${icon(n.id===current.id?'Check':'ChevronRight')}</button>`
const toggle = (id, title, subtitle, on) => `<label class="toggle"><span>${title}<small>${subtitle}</small></span><input type="checkbox" role="switch" id="${id}" ${on?'checked':''}></label>`

export function setupDialogs({ state, prefs, save, select, sound, stop, viewer }) {
  const panel=$('dialog')
  const body=$('#contents')
  let tab
  function close() {
    if (tab==='quiz') sound.stop()
    panel.close()
  }
  $('#close').onclick=close
  panel.addEventListener('cancel',()=>{ if(tab==='quiz') sound.stop() })
  panel.addEventListener('click',e=>{
    if (e.target===panel) {
      const box=panel.getBoundingClientRect()
      if(e.clientX<box.left||e.clientX>box.right||e.clientY<box.top||e.clientY>box.bottom) close()
    }
  })
  body.addEventListener('click',e=>{
    const btn=e.target.closest('button')
    if(!btn) return
    const {note,go}=btn.dataset
    if(note) {
      close()
      viewer.setView('left')
      select(note)
      if (window.innerWidth<=900) window.scrollTo({top:0,behavior:prefs.reduce?'instant':'smooth'})
    } else if (go) {
      close()
      viewer.setView(go)
    }
  })

  function help() {
    body.innerHTML=`
      <h3>계이름과 손 모양을 함께 익혀요</h3>
      <ol class="tips">
        <li>아래에서 음역과 계이름을 고르면 손이 움직이고 소리가 나요. 파란 점은 왼손이 짚는 곳이고 금색 줄은 소리 나는 부분이에요.</li>
        <li>왼손, 오른손, 전체를 눌러 시점을 바꿔 보세요. 드래그하면 회전하고, 두 손가락을 벌리거나 마우스 휠을 굴리면 확대돼요.</li>
        <li>피치카토는 손으로 뜯고 아르코는 활로 켜요. 연주 속도를 낮추면 음높이는 그대로 두고 손을 천천히 볼 수 있어요.</li>
      </ol>
      <h3>악보와 실제 소리</h3>
      <p>콘트라베이스는 악보에 적힌 음보다 한 옥타브 낮게 울려요. 가온 도(C4)를 연주하면 실음은 C3예요. 개방현은 낮은 줄부터 E1, A1, D2, G2예요.</p>
      <h3>곡 연습</h3>
      <ol class="tips">
        <li>짧은 노래 다섯 곡을 듣기, 한 음씩, 어려운 곳, 따라 연주의 네 걸음으로 익혀요. 모두 라장조이고, 제1포지션에서 손 자리를 옮기지 않아요.</li>
        <li>칸 위의 ‘D·4’는 D현을 4번 새끼손가락으로 누른다는 뜻이에요. 0은 개방현이에요. 아르코에서는 칸 아래의 ⊓가 내림활, ∨가 올림활이에요.</li>
        <li>주황 테두리는 다음 음이고, 붉은 세모는 그 앞에서 현을 바꾸는 어려운 곳이에요. 연주가 맞았는지는 확인하지 않아요.</li>
      </ol>
      <p>곡의 조와 손가락, 활 방향은 강사 확인 전이에요. 선생님과 확인해 주세요.</p>
      <h3>키보드 단축키</h3>
      <dl class="shortcuts">${Object.values(groups).map(g=>'<div><dt>'+g.label+'</dt><dd><kbd>'+g.key+' + 1–'+g.notes.length+'</kbd></dd></div>').join('')}
        <div><dt>선택한 음역에서 고르기</dt><dd><kbd>1–8</kbd></dd></div>
        <div><dt>이전 음 · 다음 음</dt><dd><kbd>←</kbd><kbd>→</kbd></dd></div>
        <div><dt>재생 · 정지 / 선택한 버튼 실행</dt><dd><kbd>Space</kbd></dd></div>
        <div><dt>확대 화면이나 창 닫기</dt><dd><kbd>Esc</kbd></dd></div>
        <div><dt>곡 연습에서 곡 고르기</dt><dd><kbd>1–5</kbd></dd></div>
        <div><dt>곡 연습에서 앞뒤 줄</dt><dd><kbd>←</kbd><kbd>→</kbd></dd></div>
      </dl>
      <p>브라우저가 Ctrl 또는 Alt와 숫자 조합을 탭 전환 등으로 먼저 사용할 수 있어요. 이때는 음역을 누른 뒤 숫자만 눌러 주세요.</p>
      ${extra}
      <p class="credit">3/4 크기 콘트라베이스와 합성 연습음을 사용해요. ${sources}</p>`
  }

  function settings() {
    body.innerHTML=`
      <h3>소리 크기</h3>
      <label class="level">${icon('VolumeX')}<input id="volume" aria-label="소리 크기" type="range" min="0" max="100" step="1" value="${prefs.muted?0:Math.round(prefs.volume*100)}"><output for="volume"></output></label>
      <h3>아르코 활 잡는 법</h3>
      <div class="switch-group"><button data-bow="fr">프랑스식</button><button data-bow="de">독일식</button></div>
      <p id="grip"></p>
      ${toggle('marker','운지 표시','짚을 손가락과 위치를 표시해요.',prefs.marker)}
      ${toggle('ghost','손을 반투명하게 보기','손에 가려진 지판과 줄을 볼 수 있어요.',prefs.ghost)}
      ${toggle('reduce','움직임 줄이기','이동 과정을 건너뛰고 마지막 자세를 보여 줘요.',prefs.reduce)}
      <button class="outline" id="restore">${icon('RotateCcw')}기본 설정 복원</button>`
    const refresh=()=>{
      pressed('[data-bow]',el=>el.dataset.bow===prefs.bow)
      $('#grip').textContent=prefs.bow==='fr'?'손등이 위를 향하게 활을 위에서 잡아요.':'손바닥이 위를 향하게 활을 아래에서 받쳐요.'
      $('output').textContent=$('#volume').value+'%'
    }
    refresh()
    $('#volume').oninput=e=>{
      prefs.volume=+e.target.value/100
      prefs.muted=!prefs.volume
      save()
      refresh()
    }
    $$('[data-bow]').forEach(el=>el.onclick=()=>{
      prefs.bow=el.dataset.bow
      save()
      refresh()
      viewer.syncHand()
    })
    $$('.toggle input').forEach(el=>el.onchange=()=>{prefs[el.id]=el.checked; save()})
    $('#restore').onclick=()=>{
      Object.assign(prefs,{speed:1,volume:.84,muted:false,bow:'fr',marker:true,ghost:false,reduce:matchMedia('(prefers-reduced-motion: reduce)').matches})
      save()
      viewer.syncHand()
      viewer.setView(state.view,true)
      settings()
    }
  }

  function guidance() {
    const n=state.note
    const pluck=prefs.mode==='pluck'
    const related=all.filter(a=>a.written===n.written)
    const right=pluck?n.right:(prefs.bow==='fr'?'손등이 위로 가도록 활을 위에서 잡아요.':'활의 손잡이를 손바닥으로 아래에서 받쳐요.')+' '+n.str+'현에 활털을 얹고 브리지와 나란하게 그어요.'
    body.innerHTML=`
      <div class="learn-name"><b>${n.sol} <small>${n.abc}</small></b><span>${nameOf(n)}</span></div>
      <h3>왼손</h3><p>${n.left} ${n.thumb}</p>
      <div class="jump"><button data-go="left">왼손 보기 ${icon('ChevronRight')}</button><button data-go="thumb">엄지 보기 ${icon('ChevronRight')}</button></div>
      <h3>오른손 · ${pluck?'피치카토':'아르코'}</h3>
      <p>${right}</p>
      <div class="jump"><button data-go="right">오른손 보기 ${icon('ChevronRight')}</button></div>
      ${n.pos==='ext'?extra:''}
      ${related.length>1?'<h3>같은 음의 다른 운지</h3>'+related.map(a=>fingerButton(a,n)).join(''):''}`
  }

  function chart() {
    const strings=['E','A','D','G']
    const max=24
    const rows=Array.from({length:max+1},(_,semi)=>{
      const cells=strings.map(s=>{
        const list=all.filter(n=>n.str===s&&n.semi===semi)
        if(!list.length) return '<span aria-hidden="true">–</span>'
        const n=list[0]
        const standard=getNote(n.written)
        const choice=list.find(a=>a.id===state.note.id)||list.find(a=>a.id===standard?.id)||n
        return `<button data-place="${choice.id}" aria-label="${s}현 ${n.sol} ${n.abc}" aria-pressed="${choice.id===state.note.id}"><b>${n.sol}</b><small>${n.abc}</small></button>`
      })
      return `<div class="chart-row"><span>${semi||'개방'}</span>${cells.join('')}</div>`
    })
    body.innerHTML=`<p>왼쪽 숫자는 개방현부터의 반음 수예요. 원하는 음을 고르면 가능한 운지를 볼 수 있어요.</p>
      <div class="chart">
        <div class="chart-row scale"><span>반음</span>${strings.map(s=>'<span>'+s+'현</span>').join('')}</div>
        ${rows.slice(0,15).join('')}
        <div class="upper-caption">G현 엄지 포지션 예시</div>
        ${rows.slice(15).join('')}
      </div>
      <div id="choices"></div>`
    const choices=id=>{
      const n=notes[id]
      pressed('[data-place]',el=>el.dataset.place===id)
      const related=all.filter(a=>a.str===n.str&&a.semi===n.semi)
      $('#choices').innerHTML='<h3>'+n.str+'현 · '+n.sol+' '+n.abc+' <small>실음 '+n.sounding+'</small></h3>'+
        '<div class="options">'+related.map(a=>fingerButton(a,state.note)).join('')+'</div>'
    }
    choices(state.note.id)
    $$( '[data-place]' ).forEach(el=>el.onclick=()=>choices(el.dataset.place))
    requestAnimationFrame(()=>{
      const selected=$('[data-place][aria-pressed=true]')
      $('.chart').scrollTop=Math.max(0,selected.offsetTop-$('.chart').clientHeight/2)
    })
  }

  function quiz() {
    const bank=groups[state.group].notes.map(getNote)
    const questions=shuffle(bank).slice(0,5)
    let i=0, correct=0
    const wrong=[]
    function ask() {
      const n=questions[i]
      const choices=shuffle([n,...shuffle(bank.filter(a=>a!==n)).slice(0,3)])
      body.innerHTML=`<div class="quiz-head"><b>${groups[state.group].label}</b><span>${i+1} / 5</span></div>
        <div class="quiz-bar"><span style="width:${(i+1)*20}%"></span></div>
        <h3 class="question">악보에 표시된 음은 무엇일까요?</h3>
        <div class="quiz-score">${staff(n).replace(/aria-label="[^"]+"/,'aria-label="퀴즈 악보"')}</div>
        <button id="listen">${icon('Volume2')} 소리 듣기</button>
        <div class="quiz-options">${choices.map(a=>'<button data-answer="'+a.id+'">'+a.sol+'<small>'+a.abc+'</small></button>').join('')}</div>
        <div id="answer" aria-live="polite"></div>`
      $('#listen').onclick=()=>{
        if(prefs.muted) { prefs.muted=false; if(!prefs.volume) prefs.volume=.84; save() }
        sound.play({...n,technique:prefs.mode==='pluck'?'pizz':'arco'})
      }
      $$('[data-answer]').forEach(el=>el.onclick=()=>{
        const ok=el.dataset.answer===n.id
        if (ok) correct++
        else wrong.push(n)
        $$('[data-answer]').forEach(a=>{
          a.disabled = true
          if(a.dataset.answer===n.id) a.classList.add('right')
          else if(a===el) a.classList.add('wrong')
        })
        $('#answer').innerHTML='<p><b>'+(ok?'정답이에요! ':'정답은 '+n.sol+'('+n.abc+')예요. ')+'</b>'+nameOf(n)+'</p><button class="primary" id="next">'+(i<4?'다음 문제':'결과 보기')+icon('ArrowRight')+'</button>'
        $('#next').focus({preventScroll:true})
        $('#next').onclick=()=>{
          sound.stop()
          if(++i<5) ask()
          else result()
        }
      })
    }
    function result() {
      body.innerHTML=`<div class="results">${icon('GraduationCap')}<h3>5문제 중 ${correct}문제를 맞혔어요</h3>
        ${wrong.length?'<p>아래 음을 누르면 3D 운지로 복습할 수 있어요.</p>'+wrong.map(n=>'<button class="alt-finger" data-note="'+n.id+'">'+n.sol+' '+n.abc+' · '+n.fingerName+icon('ChevronRight')+'</button>').join(''):'<p>다른 음역에서도 연습해 보세요.</p>'}
        <button id="again" class="primary">${icon('RefreshCw')}다시 풀기</button></div>`
      $('#again').onclick=quiz
    }
    ask()
  }
  function open(name) {
    stop()
    tab=name
    panel.dataset.tab=name
    $('#title').textContent=titles[name]
    ;({chart,settings,help,guidance,quiz})[name]()
    panel.showModal()
    panel.scrollTop=0
    body.scrollTop=0
  }
  return {open}
}
