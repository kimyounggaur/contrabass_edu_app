import { defineConfig } from 'vite'
import { readFileSync, readdirSync } from 'node:fs'

// 배포판에는 실제로 사용되는 Pretendard 글자 묶음만 포함한다.
const lessonFonts = {
  name: 'lesson-fonts',
  enforce: 'pre',
  apply: 'build',
  transform(css, id) {
    if (!id.endsWith('pretendardvariable-dynamic-subset.css')) return
    const sources=['index.html', ...readdirSync('src').filter(x=>/\.(js|css|json)$/.test(x)).map(x=>'src/'+x)]
    const used=Array.from(new Set(sources.map(file=>readFileSync(file,'utf8')).join('')), char=>char.codePointAt(0))
    const needed=block=>[...block.matchAll(/U\+([\da-f]+)(?:-([\da-f]+))?/ig)].some(([,start,end])=>{
      const low=parseInt(start,16), high=parseInt(end||start,16)
      return used.some(point=>point>=low && point<=high)
    })
    return css.replace(/@font-face\s*\{[^}]+\}/g, block=>needed(block)?block:'')
  }
}
export default defineConfig({ base:'./', plugins:[lessonFonts], build:{target:'es2022'} })
