import { decide } from './provider.js';
import { instructions, parseAction, webOrigin } from './policy.mjs';

const sessionKey = 'exceed.activeTask';
const stepLimit = 180;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const idle = () => ({status:'idle', goal:'', message:'', log:[], tabIds:[], pending:null});
let task = idle();
let controller;
let generation = 0;
let persistence = Promise.resolve();
let commands = Promise.resolve();
const ready = (async () => {
  const saved = (await chrome.storage.session.get(sessionKey))[sessionKey];
  if (!saved) return;
  task = saved;
  // A suspended worker might have acted just before shutdown. Never replay that action.
  if (task.status === 'running') {
    task.status = 'waiting';
    task.message = '작업이 일시 중단되었습니다. 페이지 상태를 확인한 뒤 이어서 진행하세요.';
    addLog(task.message);
    await publish();
  }
})();
function publicState() {
  const {status, goal, message, log, tabIds, pending} = task;
  return {status,goal,message,log,tabIds,pending:pending ? {id:pending.id,message:pending.message} : null};
}
async function publish() {
  const saved = structuredClone(task);
  const state = publicState();
  persistence = persistence.catch(() => {}).then(() => chrome.storage.session.set({[sessionKey]:saved}));
  await persistence;
  chrome.runtime.sendMessage({channel:'exceed-update',state}).catch(() => {});
}
function addLog(text) {
  task.log.push({text:String(text).slice(0,2500),at:Date.now()});
  task.log = task.log.slice(-160);
}
function record(text) {
  task.history.push(String(text).slice(0,3000));
  task.history = task.history.slice(-30);
}
function invalidate() {
  generation++;
  controller?.abort();
  controller = undefined;
}
function alive(token) {
  if (token !== generation || task.status !== 'running') throw Error('작업이 중지되었습니다.');
}
async function tabChoices(windowId) {
  const tabs = await chrome.tabs.query(windowId == null ? {currentWindow:true} : {windowId});
  return tabs.filter(t => !t.incognito && webOrigin(t.url)).map(t => ({id:t.id, title:t.title || '',url:webOrigin(t.url),active:t.active}));
}
async function start(msg, windowId) {
  if (['running','review','waiting'].includes(task.status)) throw Error('먼저 진행 중인 작업을 중지하세요.');
  const goal = typeof msg.goal === 'string' ? msg.goal.trim() : '';
  if (!goal || goal.length > 8000) throw Error('작업 내용을 8,000자 이내로 입력하세요.');
  const choices = await tabChoices(windowId);
  if (!Array.isArray(msg.tabIds) || !msg.tabIds.length || msg.tabIds.length > 15) throw Error('작업할 웹 탭을 1~15개 선택하세요.');
  const tabIds = [...new Set(msg.tabIds)];
  const sites = {};
  for (const id of tabIds) {
    const selected = choices.find(t => t.id === id);
    if (!selected) throw Error('선택한 웹 탭이 닫혔습니다.');
    sites[id] = [selected.url];
  }
  invalidate();
  task = {...idle(), status:'running', goal, tabIds, sites, tabId:tabIds[0], frameId:0,
    history:[], notes:[], steps:0, message:'선택한 탭을 확인하고 있습니다.'};
  addLog('작업 시작 · ' + Object.values(sites).map(x=>x[0]).join(', '));
  await publish();
  launch();
}
async function pause(status, message, pending = null) {
  task.status = status;
  task.message = message;
  task.pending = pending ? {...pending,id:crypto.randomUUID()} : null;
  addLog(message);
  await publish();
}
function requestSite(tabId, origin, frameId) {
  const message = origin + '의 화면을 모델과 공유하고 작업에 사용하도록 허용할까요?';
  return pause('review', message, {kind:'site',tabId,origin,frameId,message});
}
async function frameList(tabId) {
  const frames = await chrome.webNavigation.getAllFrames({tabId});
  return (frames || []).map(f => ({id:f.frameId, doc:f.documentId, origin:webOrigin(f.url), parent:f.parentFrameId})).filter(f=>f.origin);
}
async function documentCall(tabId, frame, type, action, guard) {
  const target = frame.doc ? {documentIds:[frame.doc]} : {frameIds:[frame.id]};
  await chrome.scripting.executeScript({target:{tabId,...target},files:['content.js']});
  if (guard) await guard();
  const match = frame.doc ? {documentId:frame.doc} : {frameId:frame.id};
  const reply = await chrome.tabs.sendMessage(tabId,{channel:'exceed-document', origin:frame.origin, type, action},match);
  if (!reply?.ok) throw Error(reply?.error || '페이지에 접근할 수 없습니다.');
  return reply.result;
}
async function context(token) {
  const frames = await frameList(task.tabId);
  alive(token);
  const top = frames.find(f=>f.id === 0);
  if (!top) throw Error('현재 탭은 AI로 조작할 수 없는 화면입니다.');
  const sites = task.sites[task.tabId];
  if (!sites.includes(top.origin)) { await requestSite(task.tabId,top.origin,0); return; }
  const frame = frames.find(f=> f.id === task.frameId) || top;
  task.frameId = frame.id;
  if (!sites.includes(frame.origin)) { await requestSite(task.tabId,frame.origin,frame.id); return; }
  const view = await documentCall(task.tabId,frame,'snapshot');
  alive(token);
  const choices = await Promise.all(task.tabIds.map(async id => {
    try {
      const tab = await chrome.tabs.get(id);
      const origin = webOrigin(tab.url);
      return {id,origin,title:task.sites[id].includes(origin) ? tab.title : '',active:task.tabId === id};
    } catch {return {id,closed:true};}
  }));
  alive(token);
  const observation = {tabId:task.tabId,frameId:frame.id,frames:frames.slice(0,64).map(f=>({id:f.id,origin:f.origin,parent:f.parent})),
    page:{title:view.title,text:view.text,elements:view.elements,scroll:view.scroll}};
  return {frame,docKey:view.docKey,choices,observation};
}
function actionLabel(action, label) {
  const names = {click:'클릭',fill:'입력',select:'선택',press:'키 입력',scroll:'스크롤'};
  return (names[action.type] || action.type) + ' · ' + label;
}
async function executeElement(current, action, approved, token) {
  alive(token);
  const {frame,docKey} = current;
  const tabId = task.tabId;
  const liveFrames = await frameList(tabId);
  alive(token);
  const top = liveFrames.find(f=>f.id === 0);
  if (!top || !task.sites[tabId].includes(top.origin) || !liveFrames.some(f=>f.id === frame.id && f.origin === frame.origin && f.doc === frame.doc))
    throw Error('탭이 이동했습니다. 현재 화면을 다시 확인합니다.');
  const command = {...action,docKey,approved};
  const info = await documentCall(tabId,frame,'inspect',command);
  alive(token);
  const label = actionLabel(action,info.name);
  if (info.risk === 'manual') {
    await pause('waiting', '직접 처리해 주세요 · ' + info.name + '. 완료 후 이어서 진행하세요.');
    return;
  }
  if (info.risk === 'review' && !approved) {
    const message = frame.origin + '에서 ' + label + ' 작업을 실행할까요?';
    await pause('review',message,{kind:'action',message,frame,docKey,action,tabId});
    return;
  }
  // Persist intent before a side effect so a restart cannot replay blindly.
  task.message = label;
  await publish();
  alive(token);
  await documentCall(tabId,frame,'apply',command,async () => {
    const top = await chrome.webNavigation.getFrame({tabId,frameId:0});
    alive(token);
    if (!top || !task.sites[tabId].includes(webOrigin(top.url))) throw Error('상위 페이지가 이동했습니다.');
  });
  alive(token);
  record(label + ' 실행. 결과는 다음 화면에서 확인.');
  addLog(label);
}
async function step(token) {
  const current = await context(token);
  if (!current) return;
  const raw = await decide({instructions,goal:task.goal,tabs:current.choices,history:{recent:task.history,notes:task.notes},observation:current.observation,signal:controller.signal});
  alive(token);
  const action = parseAction(raw);
  task.steps++;
  if (action.note) {
    // Keep item names/addresses and verified progress available across long lists.
    task.notes.push(action.note);
    task.notes = task.notes.slice(-80);
  }
  switch (action.type) {
    case 'finish': return pause('completed',action.message);
    case 'ask': return pause('waiting',action.message);
    case 'switch': {
      if (!task.tabIds.includes(action.tabId)) throw Error('선택하지 않은 탭입니다.');
      await chrome.tabs.update(action.tabId,{active:true});
      alive(token);
      task.tabId = action.tabId; task.frameId = 0;
      record('탭 ' + action.tabId + ' 전환'); addLog('탭 전환 · ' + action.tabId);
      break;
    }
    case 'frame': {
      const frame = current.observation.frames.find(f=>f.id === action.frameId);
      if (!frame) throw Error('해당 프레임을 찾지 못했습니다.');
      if (!task.sites[task.tabId].includes(frame.origin)) return requestSite(task.tabId,frame.origin,frame.id);
      task.frameId = frame.id; record('프레임 ' + frame.id + ' 전환');
      break;
    }
    case 'wait': await sleep(1000); alive(token); record('1초 대기'); break;
    default: await executeElement(current,action,false,token);
  }
  if (token === generation && task.status === 'running') await publish();
}
async function loop(token) {
  let failures = 0;
  while (token === generation && task.status === 'running') {
    if (task.steps >= stepLimit) { await pause('waiting','작업 단계를 모두 사용했습니다. 진행 내역을 확인하고 이어서 진행할 수 있습니다.'); return; }
    try {
      await step(token);
      failures = 0;
    } catch (error) {
      if (token !== generation || task.status !== 'running') return;
      const reason = String(error.message || error).slice(0,1000);
      if (++failures >= 3 || /모델|native|host|OAuth|API|로그인|연결|인증/i.test(reason)) {
        await pause('waiting',reason + ' · 문제를 해결한 뒤 이어서 진행하세요.');
        return;
      }
      record('직전 작업 오류: ' + reason + '. 현재 화면을 재확인하세요.');
      addLog(reason);
      await publish();
    }
    if (token === generation && task.status === 'running') await sleep(550);
  }
}
function launch() {
  controller = new AbortController();
  const token = ++generation;
  void loop(token).catch(async err=>{
    if (token === generation && task.status === 'running') await pause('failed',String(err.message || err));
  });
}
async function approval(allow, requestId) {
  if (task.status !== 'review' || !task.pending) throw Error('대기 중인 확인 요청이 없습니다.');
  const pending = task.pending;
  if (!requestId || requestId !== pending.id) throw Error('이 확인 요청은 더 이상 유효하지 않습니다.');
  task.pending = null;
  if (!allow) {
    record('사용자가 이 작업을 거부함: ' + pending.message);
    return pause('waiting','요청을 거절했습니다. 다른 방법을 지시하거나 작업을 중지하세요.');
  }
  task.status = 'running';
  if (pending.kind === 'site') {
    const currentFrames = await frameList(pending.tabId);
    const current = currentFrames.find(f => f.id === pending.frameId);
    const top = currentFrames.find(f => f.id === 0);
    if (!current || current.origin !== pending.origin || !top || (current.id !== 0 && !task.sites[pending.tabId].includes(top.origin))) {
      return pause('waiting','확인을 기다리는 동안 사이트가 이동했습니다. 현재 페이지를 확인한 뒤 이어서 진행하세요.');
    }
    task.sites[pending.tabId].push(pending.origin);
    task.frameId = pending.frameId;
    record('사용자가 사이트 사용을 허용함: ' + pending.origin);
  } else if (pending.kind === 'popup') {
    const tab = await chrome.tabs.get(pending.tabId);
    if (webOrigin(tab.url) !== pending.origin) return pause('waiting','새 탭의 사이트가 바뀌었습니다. 탭 선택을 확인한 뒤 다시 시작하세요.');
    task.sites[tab.id] = [pending.origin]; task.tabIds.push(tab.id);
    task.tabId = tab.id; task.frameId = 0;
    record('사용자가 새 탭을 허용함: ' + pending.origin);
  } else {
    try { await executeElement(pending,pending.action,true,generation); }
    catch (e) {record('승인 뒤 작업 상태 변경: ' + e.message); addLog('현재 화면을 다시 확인합니다.');}
  }
  if (task.status === 'running') {await publish(); launch();}
}
async function handle(msg, sender) {
  await ready;
  if (msg.type === 'state') return {ok:true,state:publicState()};
  if (msg.type === 'tabs') return {ok:true,tabs:await tabChoices(sender.tab?.windowId)};
  switch (msg.type) {
    case 'start': await start(msg,sender.tab?.windowId); break;
    case 'approve': await approval(true,msg.requestId); break;
    case 'deny': await approval(false,msg.requestId); break;
    case 'stop':
      invalidate();
      await pause('stopped','사용자가 작업을 중지했습니다.'); break;
    case 'resume':
      if (task.status !== 'waiting') throw Error('이어서 진행할 작업이 없습니다.');
      invalidate();
      if (task.steps >= stepLimit) task.steps = 0;
      if (typeof msg.text === 'string' && msg.text.trim()) {
        const text = msg.text.trim().slice(0,4000);
        record('사용자 응답: ' + text); addLog('사용자 · ' + text);
      } else record('사용자가 현재 화면을 확인하고 계속 진행하도록 요청함.');
      task.status = 'running'; task.message = '작업을 이어서 진행합니다.';
      await publish(); launch(); break;
    default: throw Error('알 수 없는 명령입니다.');
  }
  return {ok:true,state:publicState()};
}
chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL('panel.html')) || msg?.channel !== 'exceed') return;
  commands = commands.catch(()=>{}).then(()=>handle(msg,sender)).then(reply,e=>reply({ok:false,error:String(e.message || e)}));
  return true;
});
chrome.sidePanel.setPanelBehavior({openPanelOnActionClick:true}).catch(()=>{});
// A task may open a new foreground tab. Include it only after explicit consent.
chrome.webNavigation.onCompleted.addListener(async details=>{
  if (details.frameId !== 0 || task.status !== 'running' || task.tabIds.includes(details.tabId) || task.tabIds.length >= 15) return;
  const token = generation;
  const tab = await chrome.tabs.get(details.tabId).catch(()=>null);
  const origin = webOrigin(tab?.url);
  if (!origin || !tab.active || tab.openerTabId !== task.tabId || token !== generation || task.status !== 'running') return;
  invalidate();
  const message = '열린 새 탭 ' + origin + '을 이 작업에 포함할까요?';
  await pause('review',message,{kind:'popup',tabId:tab.id,origin,message});
});
