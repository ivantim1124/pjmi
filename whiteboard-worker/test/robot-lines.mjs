import assert from 'node:assert/strict';
import {robotLines} from '../public/robot-lines.js';
import {parseStroke} from '../src/history.js';
const paths=Array.from({length:12},(_,i)=>({kind:'hatch',width:2,color:i<6?'#123456':'#aabbcc',
  points:Array.from({length:1200},(_,j)=>[j%2?400.25:10.25,i*600+Math.floor(j/2)+.75])}));
for(const offset of [0,999999900000]){
  const transform=([x,y])=>[x+offset,y+offset];
  const lines=robotLines(paths,transform,x=>x);
  for(const line of lines){
    assert.ok(parseStroke({...line,id:'testline'}));
    assert.ok(JSON.stringify(line).length<72000);
  }
  for(const color of ['#123456','#aabbcc']){
    const points=items=>items.filter(s=>s.color===color).flatMap(s=>s.points);
    assert.deepEqual(points(lines),points(paths).map(transform));
  }
  if(!offset) assert.equal(lines.length,4);
}
