const fs = require('node:fs')
const assert = require('node:assert/strict')
const { JSDOM } = require(process.cwd() + '/private-app/node_modules/jsdom')
const read = file => fs.readFileSync(__dirname+'/lab/'+file,'utf8')
async function run(){
  const w = new JSDOM(read('index.html'),{runScripts:'outside-only'}).window
  const doc=w.document
  let closed=false
  let calls=0
  w.claude={use:async name=>{
    assert.equal(name,'agent')
    return {open:async(key,opts)=>{
      assert.match(key,/^lab:/)
      const tool=opts.tools[0]
      return {close(){closed=true},async send(prompt,{signal,onAnswer}){
        calls++
        if (calls===2) return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('cancelled'))))
        const a = {kind:'text',id:'a',text:'Start'}
        const t = {kind:'tool',id:'1',name:tool.name,status:'requested'}
        onAnswer({parts:[a,t]})
        const result=tool.execute({},{signal,callId:'1'})
        assert.equal(result.rows.length,2)
        assert.equal(result.total,3)
        const b={kind:'text',id:'b',text:'<img> end'}
        onAnswer({parts:[a,{...t,status:'success'},b]})
        return {text:'Start end',truncated:false}
      }}
    }}
  }}
  w.eval(read('report.js'))
  w.eval(read('page.js'))
  await new Promise(resolve=>setImmediate(resolve))
  const f=doc.querySelector('form')
  assert.equal(f.querySelector('button').disabled,false)
  function send(){
    f.elements.namedItem('question').value='Show results'
    return f.onsubmit({preventDefault(){}})
  }
  await send()
  assert.equal(doc.querySelector('#status').textContent,'Finished')
  assert.deepEqual([...doc.querySelectorAll('section pre')].map(n=>n.textContent),['text Start','dependencies success','text <img> end'])
  assert.equal(doc.querySelector('img'),null)
  const text = JSON.parse(doc.querySelector('#report').textContent)
  assert.equal(text.rows[0].alloc,20480)
  const pending=send()
  await send()
  doc.querySelector('#stop').click()
  await pending
  assert.equal(calls,2)
  assert.equal(doc.querySelector('#status').textContent,'Stopped')
  w.dispatchEvent(new w.Event('pagehide'))
  assert(closed)
  w.close()
  console.log('Lab passed: 2 of 3 rows, ordered updates, inert text, busy guard, Stop, close')
}
run().catch(e=>{console.error(e);process.exitCode=1})
