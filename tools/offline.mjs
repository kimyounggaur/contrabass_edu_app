// Vite 빌드가 끝난 뒤 실행한다. 서브디렉터리에 배포해도 이 앱의 파일만 저장한다.
import { createHash } from 'node:crypto'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join, sep } from 'node:path'
import { getNote, groups } from '../src/notes.js'
import { SONG_NOTES } from '../src/songs.js'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const files = (await readdir(dist, { recursive: true, withFileTypes: true }))
  .filter(entry => entry.isFile())
  .map(entry => join(entry.parentPath, entry.name).slice(dist.length).split(sep).join('/'))
  .filter(name => name !== 'sw.js' && !name.endsWith('.map'))
  .sort()

const core = []
const optional = []
const lessonStills = new Set([...Object.values(groups).flatMap(g=>g.notes.map(w=>getNote(w).id)), ...SONG_NOTES].map(id=>'stills/'+id+'.webp'))
const digest = createHash('sha256').update(await readFile(new URL(import.meta.url)))
let bytes = 0
for (const name of files) {
  const data = await readFile(join(dist, name))
  digest.update(JSON.stringify([name, data.length])).update(data)
  const still = name.startsWith('stills/') && name.endsWith('.webp')
  if (still && !lessonStills.has(name) && !/^stills\/(?:whole|(?:fr|de|pluck)-[GDAE])\.webp$/.test(name)) {
    optional.push(name)
  } else {
    core.push(name)
    bytes += data.length
  }
}
if (!core.includes('index.html')) throw new Error('먼저 Vite 빌드를 실행하세요.')

const version = digest.digest('hex').slice(0, 16)
const source = `
const scope = self.registration.scope
const prefix = 'contrabass:' + scope + ':'
const current = prefix + '${version}'
const core = ${JSON.stringify(core)}
const files = new Set([...core, ...${JSON.stringify(optional)}])

self.addEventListener('install', event => {
  // 새 버전의 파일을 모두 확보할 때까지 기존 버전을 유지한다.
  event.waitUntil(caches.open(current).then(cache =>
    cache.addAll(core.map(name => new Request(scope + name, { cache: 'reload' })))
  ))
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(prefix) && key !== current) await caches.delete(key)
    }
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', event => {
  const request = event.request
  if (request.method !== 'GET' || !request.url.startsWith(scope) || request.headers.has('range')) return
  const name = request.url.slice(scope.length).split('?')[0] || 'index.html'
  if (!files.has(name)) return
  event.respondWith((async () => {
    const cache = await caches.open(current)
    const key = scope + name
    const cached = await cache.match(key)
    if (cached) return cached
    const response = await fetch(request)
    if (response.ok && !response.redirected) {
      event.waitUntil(cache.put(key, response.clone()).catch(() => {}))
    }
    return response
  })())
})
`

await writeFile(join(dist, 'sw.js'), source)
console.log(`Offline · ${core.length} files · ${(bytes / 1e6).toFixed(2)} MB · ${version}`)
