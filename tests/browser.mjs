import { chromium } from 'playwright'
import { existsSync } from 'node:fs'
import { preview } from 'vite'
import { strict as assert } from 'node:assert'
import { getNote, groups } from '../src/notes.js'

const server=await preview({preview:{host:'127.0.0.1',port:4198,strictPort:true}})
const url=server.resolvedUrls.local[0]
const chrome='C:/Program Files/Google/Chrome/Application/chrome.exe'
const browser=await chromium.launch({
  executablePath:process.env.CHROME_PATH || (existsSync(chrome)?chrome:undefined),
  args:['--enable-unsafe-swiftshader']
})
const errors=[]
try{
  const page=await browser.newPage({viewport:{width:1366,height:768}})
  page.on('pageerror',e=>{errors.push(e.message);console.log(e)})
  page.on('requestfailed',r=>{if(!r.failure().errorText.includes('ERR_ABORTED')) console.log('요청 실패',r.url())})
  page.on('response',r=>{ if(r.status()>=400) errors.push(r.status()+' '+r.url()) })
  page.on('console',m=>{if(m.type()==='error') errors.push(m.text().slice(0,120))})
  await page.addInitScript(()=>{
    const original=AudioBufferSourceNode.prototype.start
    window.plays=[]
    AudioBufferSourceNode.prototype.start=function(...args){
      const signal=this.buffer.getChannelData(0)
      window.plays.push({loud:signal.some(v=>Math.abs(v)>.01),seconds:this.buffer.duration})
      return original.apply(this,args)
    }
  })
  const click=selector=>page.locator(selector).first().click()
  const get=selector=>page.locator(selector).innerText()
  const press=key=>page.keyboard.press(key)
  const waitSound=async count=>page.waitForFunction(n=>window.plays.length>=n,count,{timeout:12000})
  const count=()=>page.evaluate(()=>window.plays.length)
  const playAndWait=async action=>{
    const n=await count()
    await action()
    await waitSound(n+1)
  }
  await page.goto(url)
  await page.waitForSelector('[data-ready="true"]')
  assert.equal(await get('#abc'),'C4')
  assert.equal(await get('#sounding'),'C3')
  await playAndWait(()=>click('#play'))
  await click('#play')
  await playAndWait(()=>press('Control+3'))
  assert.equal(await get('#abc'),'E4')
  await playAndWait(()=>press('Shift+5'))
  assert.equal(await get('#abc'),'G5')
  await playAndWait(()=>press('Alt+1'))
  assert.equal(await get('#abc'),'C♯4')
  await playAndWait(()=>click('[data-mode="bow"]'))
  await click('[data-view="right"]')
  await click('[data-open=settings]')
  await click('[data-bow=de]')
  await click('#ghost')
  await click('#reduce')
  await click('#close')
  await playAndWait(()=>press('Control+8'))
  assert.equal(await get('#abc'),'C5')
  await click('[data-view="whole"]')
  await click('#expand')
  await click('[data-action=in]')
  await click('[data-action=out]')
  await press('Escape')
  await click('[data-view=left]')
  await click('[data-mode=pluck]')
  console.log('재생 · 활 · 확대 · 손 전환 확인')
  for(const [group, info] of Object.entries(groups)){
    for(const [i,w] of info.notes.entries()){
      await press((info.key==='Ctrl'?'Control':info.key)+'+'+(i+1))
      assert.equal(await get('#abc'),getNote(w).abc)
      assert.equal(await get('#sounding'),getNote(w).sounding)
    }
    assert.equal(await page.locator('[data-group="'+group+'"]').getAttribute('aria-pressed'),'true')
  }
  await press('Control+1')
  await click('[data-open=chart]')
  await click('[data-place=E-open]')
  await click('[data-note=E-open]')
  assert.equal(await get('#abc'),'E2')
  await click('#advice')
  await click('[data-go=thumb]')
  await click('[data-view=left]')
  await click('[data-open=chart]')
  await click('[data-place="G-p7-1"]')
  await click('[data-note=G-p6-3-harm]')
  assert.match(await get('#finger'),/하모닉스/)
  await click('[data-open=quiz]')
  await playAndWait(()=>click('#listen'))
  for(let i=0;i<5;i++){
    await click('[data-answer]')
    await click('#next')
  }
  assert.match(await get('.results'),/5문제/)
  await press('Escape')
  await click('[data-open=help]')
  await click('#close')
  await press('Shift+2')
  await page.selectOption('#speed select','1.5')
  await click('#auto')
  await page.waitForFunction(()=>document.querySelector('#abc').textContent==='G5' && !document.querySelector('main.playing'),null,{timeout:19000})
  assert.ok(await page.evaluate(()=>window.plays.every(x=>x.loud)))
  console.log('단축키 18개 · 운지표 · 퀴즈 · 연속 재생 확인')
  for(const [width,height] of [[320,640],[360,740],[390,844],[412,915],[640,360],[768,1024],[912,1160],[1024,768],[1440,900]]){
    await page.setViewportSize({width,height})
    await press('Control+1')
    await page.waitForTimeout(120)
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'페이지 너비 '+width)
    if(width===390){
      assert.ok(await page.evaluate(()=>document.querySelector('.key:last-child').getBoundingClientRect().bottom<=innerHeight))
    }
  }
  assert.deepEqual(errors,[])
  console.log('320~1440px 가로 넘침 없음')
  const mobile=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true})
  mobile.on('pageerror',err=>errors.push(err))
  await mobile.goto(url)
  await mobile.waitForSelector('[data-ready="true"]')
  await mobile.tap('[data-group=high]')
  await mobile.tap('.key:last-child')
  await mobile.waitForFunction(()=>document.querySelector('.callouts').dataset.id==='G-ext-24')
  assert.equal(await mobile.innerText('#abc'),'G5')
  await mobile.tap('#expand')
  await mobile.tap('#expand')
  console.log('터치와 빠른 음 전환 확인')
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller,null,{timeout:15000})
  await page.context().setOffline(true)
  await page.reload()
  await page.waitForSelector('[data-ready="true"]',{timeout:15000})
  await playAndWait(()=>press('Shift+5'))
  await playAndWait(()=>click('[data-mode=bow]'))
  await page.context().setOffline(false)
  console.log('오프라인 재접속 · 높은 솔 · 아르코 재생 확인')
  const fallback=await browser.newPage()
  await fallback.addInitScript(()=>{
    window.AudioContext=undefined
    window.webkitAudioContext=undefined
    const play=HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play=function(...args){
      this.addEventListener('playing',()=>window.started=true)
      return play.apply(this,args)
    }
    const get=HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext=function(name,...args){
      return name.startsWith('webgl')?null:get.call(this,name,...args)
    }
  })
  await fallback.goto(url)
  await fallback.waitForSelector('[data-ready=still]')
  await fallback.click('[data-group=sharp]')
  await fallback.click('.key:last-child')
  await fallback.waitForFunction(()=>document.querySelector('#still').src.endsWith('G-ext-15.webp') && document.querySelector('#still').naturalWidth>0)
  await fallback.waitForFunction(()=>window.started)
  assert.deepEqual(errors,[])
  console.log('WebGL 및 Web Audio 미지원 기기 정지 화면과 WAV 재생 확인')
}finally{
  await browser.close()
  server.httpServer.close()
}
