// Run with Node 22+ and the ungoogled Chromium executable used by Exceed.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {mkdtemp, cp, readFile, writeFile, rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
const chromePath = process.argv[2];
if (!chromePath) throw Error('Usage: node tests/browser-harness.mjs <chromium executable>');
const source = fileURLToPath(new URL('../extension/', import.meta.url));
const temporary = await mkdtemp(path.join(tmpdir(),'exceed-harness-'));
const profile = path.join(temporary,'profile');
const extension = path.join(temporary,'extension');
const servers = [];
let child, panel;
async function serve(handler) {
  const server = createServer((req,res)=>{
    res.setHeader('content-type','text/html; charset=utf-8');
    res.end('<!doctype html><meta charset=utf-8>' + handler(req,res));
  });
  servers.push(server);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  return 'http://127.0.0.1:' + server.address().port;
}
async function until(fn,limit=20000) {
  const end = Date.now()+limit;
  while (Date.now() < end) {
    const result = await fn();
    if (result) return result;
    await delay(110);
  }
  throw Error('Timed out waiting for browser fixture');
}
async function connect(url) {
  const socket = new WebSocket(url), pending = new Map();
  await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject;});
  socket.onmessage = event=>{
    const data = JSON.parse(event.data), entry=pending.get(data.id);
    if (!entry) return;
    pending.delete(data.id);
    if (data.error) entry.reject(Error(data.error.message));
    else entry.resolve(data.result);
  };
  let n=0;
  return {
    async eval(expression) {
      const id=++n;
      const reply=new Promise((resolve,reject)=>pending.set(id,{resolve,reject}));
      socket.send(JSON.stringify({id,method:'Runtime.evaluate',params:{expression,awaitPromise:true,returnByValue:true}}));
      const data=await reply;
      if (data.exceptionDetails) throw Error(data.exceptionDetails.exception?.description || data.exceptionDetails.text);
      return data.result.value;
    },
    close:()=>socket.close()
  };
}
const planner = `
export async function decide({goal,observation:o,tabs,history}) {
  const p=o.page, t=p.text, get=(label)=>p.elements.find(el=>el.label===label)?.id;
  if (JSON.stringify(p).includes('private-test-value')) throw Error('Private field leaked');
  if (goal==='cart') {
    if (t.includes('Cart now contains Jasmine')) return {type:'finish',message:'verified cart'};
    if (get('Add to cart')) return {type:'click',target:get('Add to cart')};
    if (t.includes('Query entered')) return {type:'click',target:get('Search')};
    return {type:'fill',target:get('Search catalog'),text:'Jasmine'};
  }
  if (goal==='transfer') {
    if (p.title==='Source') return {type:'frame',frameId:o.frames.find(f=>f.id!==0).id};
    if (p.title==='Saved places') {
      const places = p.text.split('\\n').filter(s=>s.includes(' • '));
      if (places.length!==2) throw Error('Source entries missing in embedded frame');
      return {type:'switch',tabId:tabs.find(tab=>tab.title==='Destination').id,note:JSON.stringify(places)};
    }
    const places=JSON.parse(history.notes[0]);
    const missing=places.find(place=>!t.includes('Saved: '+place));
    if (!missing) return {type:'finish',message:'verified both places'};
    if (t.includes('Ready: '+missing)) return {type:'click',target:get('Save place')};
    return {type:'fill',target:get('Place'),text:missing};
  }
  if (goal==='pay') return {type:'click',target:get('Pay now')};
  if (goal==='implicit pay') return {type:'press',key:'Enter',target:get('Shipping note')};
  throw Error('Unexpected test task');
}
`;
try {
  await cp(source,extension,{recursive:true});
  await writeFile(path.join(extension,'provider.js'),planner);
  const key = JSON.parse(await readFile(path.join(extension,'manifest.json'),'utf8')).key;
  const id = [...createHash('sha256').update(Buffer.from(key,'base64')).digest('hex').slice(0,32)].map(c=>'abcdefghijklmnop'[parseInt(c,16)]).join('');
  const inner = await serve(()=>'<title>Saved places</title><p>Tea Room • 11 Rose St</p><p>Garden • 28 Lake St</p>');
  const src = await serve(()=>'<title>Source</title><iframe src="'+inner+'" title="Places"></iframe>');
  const dst = await serve(()=>`<title>Destination</title><input placeholder="Place" oninput="result.textContent='Ready: '+this.value"><output id="result"></output><button onclick="places.append(Object.assign(document.createElement('p'),{textContent:'Saved: '+document.querySelector('input').value}));result.textContent=''">Save place</button><section id="places"></section>`);
  const cart = await serve((req,res)=>{
    if (req.url==='/sign-in') {res.setHeader('Set-Cookie','fixture_session=1; Path=/; HttpOnly; SameSite=Lax'); return '<title>Signed in</title>';}
    if (!req.headers.cookie?.includes('fixture_session=1')) return 'Sign in required';
    return `<title>Shop</title><input placeholder="Search catalog" oninput="if(this.value==='Jasmine') result.textContent='Query entered'"><input type="password" value="private-test-value" aria-label="Password"><button onclick="void 0" aria-labelledby="wrapper">Visible action</button><div id="wrapper">Title<span contenteditable="true" aria-label="Passcode">private-test-value</span></div><button><i contenteditable="true" role="textbox" aria-label="One time code">private-test-value</i>Other action</button><form onsubmit="document.title='Payment made';return false"><input placeholder="Shipping note"><button type="submit">Place order</button></form><output id="result"></output><button onclick="add.hidden=false">Search</button><button hidden id="add" onclick="result.textContent='Cart now contains Jasmine'">Add to cart</button><button onclick="document.title='Payment made'">Pay now</button>`;
  });
  child = spawn(chromePath,['--headless=new','--no-first-run','--no-default-browser-check','--disable-background-networking','--remote-debugging-port=0','--user-data-dir='+profile,'--disable-extensions-except='+extension,'--load-extension='+extension,'about:blank'],{windowsHide:true,stdio:'ignore'});
  child.on('error',e=>console.error(e));
  const port=await until(()=>readFile(path.join(profile,'DevToolsActivePort'),'utf8').then(s=>s.split(/\s+/)[0]).catch(()=>null));
  const cdp='http://127.0.0.1:'+port;
  async function newTab(url) {
    const r=await fetch(cdp+'/json/new?'+encodeURIComponent(url),{method:'PUT'});
    return r.json();
  }
  await newTab(cart+'/sign-in');
  await until(async()=> (await fetch(cdp+'/json/list').then(r=>r.json())).find(t=>t.title==='Signed in'));
  const shopTab = await newTab(cart);
  const sourceTab = await newTab(src); await newTab(dst);
  const panelTab = await newTab('chrome-extension://'+id+'/panel.html');
  panel=await connect(panelTab.webSocketDebuggerUrl);
  await until(()=>panel.eval('typeof chrome?.runtime?.sendMessage === "function"'));
  async function command(msg) {
    const result = await panel.eval('chrome.runtime.sendMessage('+JSON.stringify({channel:'exceed',...msg})+')');
    if (!result?.ok) throw Error('Panel command failed: '+JSON.stringify(result));
    return result;
  }
  const available=await until(async()=>{
    const list=(await command({type:'tabs'})).tabs;
    return ['Shop','Source','Destination'].every(title=>list.some(t=>t.title===title)) && list;
  });
  const tabId=title=>available.find(t=>t.title===title).id;
  async function state(status) {
    let last;
    try { return await until(async()=>{last=(await command({type:'state'})).state;
      if (['failed','waiting'].includes(last.status) && last.status!==status) throw Error(last.message);
      return last.status===status && last;}); }
    catch(e) {throw Error(e.message+' '+JSON.stringify(last));}
  }
  await command({type:'start',goal:'cart',tabIds:[tabId('Shop')]});
  assert.equal((await state('completed')).message,'verified cart');
  console.log('PASS cart through a signed-in browser tab and verified final DOM');
  await command({type:'start',goal:'transfer',tabIds:[tabId('Source'),tabId('Destination')]});
  const frameConsent = (await state('review')).pending;
  assert(frameConsent.message.includes(inner));
  await assert.rejects(command({type:'approve',requestId:'stale-button'}),/유효/);
  await command({type:'approve',requestId:frameConsent.id});
  assert.equal((await state('completed')).message,'verified both places');
  console.log('PASS cross-origin iframe consent, two tabs, two places and verified destination');
  await command({type:'start',goal:'pay',tabIds:[tabId('Shop')]});
  assert((await state('waiting')).message.includes('Pay now'));
  const shop=await connect(shopTab.webSocketDebuggerUrl);
  assert.equal(await shop.eval('document.title'),'Shop');
  await command({type:'stop'});
  await command({type:'start',goal:'implicit pay',tabIds:[tabId('Shop')]});
  assert((await state('waiting')).message.includes('Shipping note'));
  assert.equal(await shop.eval('document.title'),'Shop');
  shop.close();
  await command({type:'stop'});
  console.log('PASS explicit checkout and implicit checkout submit boundaries');
  await command({type:'start',goal:'transfer',tabIds:[tabId('Source'),tabId('Destination')]});
  const oldConsent = (await state('review')).pending;
  const sourcePage=await connect(sourceTab.webSocketDebuggerUrl);
  await sourcePage.eval('document.querySelector("iframe").src='+JSON.stringify(dst));
  await until(()=>panel.eval('chrome.webNavigation.getAllFrames({tabId:'+tabId('Source')+'}).then(fs=>fs.some(f=>f.frameId!==0 && f.url.startsWith('+JSON.stringify(dst)+')))'));
  await command({type:'approve',requestId:oldConsent.id});
  assert((await state('waiting')).message.includes('이동'));
  sourcePage.close();
  await command({type:'stop'});
  console.log('PASS stale cross-origin approval rejected');
} finally {
  panel?.close();
  if(child && child.exitCode===null){
    const exit=new Promise(resolve=>child.once('exit',resolve));child.kill();await Promise.race([exit,delay(1500)]);
  }
  for (const s of servers) {s.closeAllConnections();s.close();}
  await rm(temporary,{recursive:true,force:true,maxRetries:6,retryDelay:220}).catch(()=>{});
}
