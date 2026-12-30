import { webkit } from 'playwright'
import assert from 'node:assert/strict'
const browser=await webkit.launch({executablePath:process.env.WEBKIT_PATH||undefined})
try {
  const page=await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:390,height:844}})
  page.on('pageerror',e=>console.log('error',e))
  page.on('console',m=>{if(m.type()==='error'||m.type()==='warning')console.log(m.text().slice(0,210))})
  await page.addInitScript(()=>{
    window.started=false
    const media=HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play=function(...args) {
      this.addEventListener('playing',()=>window.started=true)
      this.addEventListener('error',()=>console.error(this.error?.message))
      return media.apply(this,args)
    }
    if (globalThis.AudioBufferSourceNode){
      const start=AudioBufferSourceNode.prototype.start
      AudioBufferSourceNode.prototype.start=function(...args){
        window.started=true
        return start.apply(this,args)
      }
    }
  })
  await page.goto(process.argv[2]||'http://127.0.0.1:5173/')
  await page.waitForSelector('[data-ready]',{timeout:15000})
  console.log('WebKit',await page.locator('.stage').getAttribute('data-ready'))
  await page.tap('[data-group=sharp]')
  await page.tap('.key:last-child')
  await page.waitForFunction(()=>window.started || !document.querySelector('#toast').hidden,null,{timeout:11000})
  assert.equal(await page.innerText('#abc'),'A♯4')
  if(await page.evaluate(()=>window.started)) console.log('WebKit: 터치 · 반음 선택 · 음 재생 시작 확인')
  else {
    assert.equal(await page.evaluate(()=>!!(window.AudioContext||window.webkitAudioContext)),false)
    assert.match(await page.innerText('#toast'),/소리를 켤 수 없어요/)
    console.log('WebKit: 터치 · 반음 선택 확인. 이 런타임은 Web Audio 미지원, 재생 불가 안내 확인.')
  }
} finally {await browser.close()}
