import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { groups, getNote, notes, keyboardChoice, pitch, staff } from '../src/notes.js'
import { renderVoice } from '../src/audio/voice.js'

test('세 음역의 모든 단축키와 C5 중복을 확인한다',()=>{
  const out=new Set()
  for(const [group, {key,notes:range}] of Object.entries(groups)) {
    for(const [i,w] of range.entries()) {
      for(const prefix of ['Digit','Numpad']) {
        const event={code:prefix+(i+1),[key.toLowerCase()+'Key']:true}
        assert.deepEqual(keyboardChoice(event,'high'),{group,index:i})
      }
      const note=getNote(w)
      assert.equal(note.midi,w-12)
      assert.equal(note.abc,pitch(w))
      assert.ok(staff(note).includes(note.abc))
      out.add(w)
    }
  }
  assert.equal(out.size,17)
  assert.equal(keyboardChoice({code:'Digit6',altKey:true},'low'),undefined)
  assert.equal(keyboardChoice({code:'Digit1',shiftKey:true,ctrlKey:true},'low'),undefined)
  assert.deepEqual(keyboardChoice({code:'Digit2'},'sharp'),{group:'sharp', index:1})
})
test('153가지 운지의 줄, 실음과 표식 좌표가 맞다',()=>{
  const point=JSON.parse(readFileSync('public/stills/points.json'))
  assert.equal(Object.keys(notes).length,153)
  for(const n of Object.values(notes)) {
    assert.equal(n.semi+[43,38,33,28][n.number-1],n.midi,n.id)
    assert.ok(n.posName && n.fingerName && n.left && n.thumb && n.right)
    assert.ok(point[n.id].every(x=>x>0 && x<1),n.id)
    assert.ok(existsSync('public/stills/'+n.id+'.webp'))
  }
})
test('피치카토와 활 주법으로 선택 가능한 음의 오디오가 생성된다',()=>{
  for(const w of new Set(Object.values(groups).flatMap(g=>g.notes))) {
    const n=getNote(w)
    for(const seconds of [0,1.7]) {
      const {wave,rate}=renderVoice({speaker:0, note:{midi:n.midi,semi:n.semi,free:false}, seconds,up:false})
      assert.ok(wave.length>rate*.5)
      assert.ok(wave.some(x=>Math.abs(x)>.01))
      assert.ok(wave.every(x=>Number.isFinite(x) && Math.abs(x)<=1))
    }
  }
})
