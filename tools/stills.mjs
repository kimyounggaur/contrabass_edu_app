// npm run dev 실행 후 node tools/stills.mjs [개발 서버 URL]
// WebGL이 없는 기기와 3D를 준비하는 동안 쓰는 투명한 정지 화면을 만든다.
import { chromium } from 'playwright'
import { mkdir, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'

const base = new URL(process.argv[2] || 'http://127.0.0.1:5173/')
const dir = new URL('../public/stills/', import.meta.url)
const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || (existsSync(chrome) ? chrome : undefined),
  args: ['--enable-unsafe-swiftshader'],
})
try {
  await mkdir(dir, { recursive: true })
  const page = await browser.newPage({ viewport: { width: 944, height: 590 } })
  const renderURL = new URL('./stills-render', base).href
  await page.route(renderURL, route => route.fulfill({
    contentType: 'text/html',
    body: `<script type="importmap">{"imports":{"three":"./model/vendor/three.module.min.js"}}</script>
      <style>* { margin: 0 } body { width: 100vw; height: 100vh } canvas { display: block }</style>
      <canvas></canvas>`,
  }))
  await page.goto(renderURL)
  const list = await page.evaluate(async () => {
    const { createStage } = await import('./model/stage.js')
    const s = window.stage = await createStage(document.querySelector('canvas'), { still: true })
    s.setCalm(true)
    await s.learnRest()
    s.setNote('G-p3-1', { instant: true, quiet: true })
    s.setView('left', { instant: true })
    await new Promise(requestAnimationFrame)
    // 정지 화면에서는 매 장면을 명시적으로 한 번만 그린다.
    window.requestAnimationFrame = () => 1
    return ['G-p3-1', ...s.play.order.filter(id => id !== 'G-p3-1')]
  })
  const points = {}
  async function save(name, id, view, kind) {
    const { src, point } = await page.evaluate(async ({ id, view, kind }) => {
      const s = window.stage
      if (s.state.right !== kind) await s.setHand(kind)
      s.setNote(id, { instant: true, quiet: true })
      s.setView(view, { instant: true })
      s.draw()
      const n = s.play.notes[id]
      const line = s.play.strings[n.string]
      const v = s.camera.position.clone().set(...line.a)
      if (n.stops.length) v.set(...n.stops.at(-1))
      // 개방현은 너트가 화면 바깥에 있을 수 있으므로 줄 위의 보이는 점을 잡는다.
      else v.lerp(v.clone().set(...line.b), (n.node || 85) / -line.b[1])
      const p = v.multiplyScalar(0.001).project(s.camera)
      const point = [(1 + p.x) / 2, (1 - p.y) / 2].map(val => +val.toFixed(6))
      const src = s.renderer.domElement.toDataURL('image/webp', id === 'G-p3-1' ? 0.95 : 0.86)
      return { src, point }
    }, { id, view, kind })
    if (!src.startsWith('data:image/webp;base64,')) throw new Error('WebP export failed for ' + id)
    await writeFile(new URL(name + '.webp', dir), Buffer.from(src.split(',')[1], 'base64'))
    if (view === 'left') {
      if (!point.every(v => Number.isFinite(v) && v >= 0 && v <= 1)) {
        throw new Error('Out-of-frame marker for ' + id)
      }
      points[id] = point
    }
  }
  for (const id of list) {
    await save(id, id, 'left', 'pluck')
    const count = Object.keys(points).length
    if (count === 1 || count % 20 === 0) console.log('Left hand', count, '/', list.length)
  }
  await writeFile(new URL('points.json', dir), JSON.stringify(points, null, 1) + '\n')
  for (const kind of ['pluck', 'fr', 'de']) {
    for (const str of 'GDAE') {
      await save(kind + '-' + str, str + '-open', kind === 'pluck' ? 'right' : 'hold', kind)
    }
  }
  await page.setViewportSize({ width: 960, height: 800 })
  await page.waitForFunction(() => window.stage.renderer.domElement.width === 960, null, { polling: 50 })
  await save('whole', 'G-p3-1', 'whole', 'pluck')
  console.log('Exported', list.length + 13, 'stills')
} finally {
  await browser.close()
}
