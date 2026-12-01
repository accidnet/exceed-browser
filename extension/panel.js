const byId = id => document.getElementById(id);
const names = { chatgpt: "ChatGPT", openai: "OpenAI", anthropic: "Anthropic", gemini: "Google Gemini" };
const states = {
  running: "작업 중", review: "확인 필요", waiting: "사용자 입력 대기",
  completed: "작업 완료", failed: "작업 실패", stopped: "작업 중지"
};
const activeStates = new Set(["running", "waiting", "review"]);
const requests = new Map();
let port, providerState, taskState, loginId;
let tabs = [], chosen = new Set(), loadedTabs = false, sending = false;
let displayingResult = true, editingSettings = false;
let lastStatus = "", lastLog = "";

function tell(message = "") {
  byId("notice").textContent = message;
  byId("notice").hidden = !message;
}

function bind(id, event, handler) {
  byId(id).addEventListener(event, async e => {
    try {
      tell();
      await handler(e);
    } catch (error) {
      tell(error.message || String(error));
    }
  });
}

async function task(type, fields = {}) {
  const reply = await chrome.runtime.sendMessage({ channel: "exceed", type, ...fields });
  if (!reply?.ok) throw new Error(reply?.error || "어시스턴트를 시작할 수 없습니다. 브라우저를 다시 열어 주세요.");
  return reply;
}

function native(type, fields = {}) {
  if (!port) {
    const current = chrome.runtime.connectNative("com.exceed.browser");
    port = current;
    current.onMessage.addListener(reply => {
      const pending = requests.get(reply.id);
      if (!pending) return;
      requests.delete(reply.id);
      if (reply.ok) pending.resolve(reply.result);
      else pending.reject(new Error(reply.error || "모델 연결 요청이 실패했습니다."));
    });
    current.onDisconnect.addListener(() => {
      const reason = chrome.runtime.lastError?.message || "";
      if (port !== current) return;
      port = undefined;
      providerState = undefined;
      const error = new Error("모델 연결 프로그램에 접속할 수 없습니다. Exceed 설치 상태를 확인해 주세요." + (reason ? " (" + reason + ")" : ""));
      for (const p of requests.values()) p.reject(error);
      requests.clear();
      updateConnection();
    });
  }
  const id = crypto.randomUUID();
  const promise = new Promise((resolve, reject) => {
    requests.set(id, { resolve, reject });
    try { port.postMessage({ id, type, ...fields }); }
    catch (error) { requests.delete(id); reject(error); }
  });
  return { id, promise };
}

function setExpanded(open) {
  byId("scope").hidden = !open;
  byId("scope-toggle").setAttribute("aria-expanded", String(open));
}

function domain(url) {
  try { return new URL(url).host; } catch { return ""; }
}

function renderScope() {
  const list = byId("tab-list");
  list.replaceChildren();
  for (const tab of tabs) {
    const row = document.createElement("label");
    row.className = "tab-option";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = chosen.has(tab.id);
    const text = document.createElement("span");
    const title = document.createElement("strong");
    title.textContent = tab.title || domain(tab.url);
    const host = document.createElement("small");
    host.textContent = domain(tab.url);
    text.append(title, host);
    row.append(checkbox, text);
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) chosen.add(tab.id);
      else chosen.delete(tab.id);
      updateScopeLabel();
    });
    list.append(row);
  }
  if (!tabs.length) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "작업할 웹사이트를 연 뒤 새로고침을 눌러 주세요.";
    list.append(empty);
  }
  updateScopeLabel();
}

function updateScopeLabel() {
  const first = tabs.find(tab => chosen.has(tab.id));
  byId("scope-summary").textContent = first ? domain(first.url) + (chosen.size > 1 ? " 외 " + (chosen.size - 1) + "개 탭" : "") : "웹사이트 탭 선택";
}

async function refreshTabs() {
  const reply = await task("tabs");
  tabs = (reply.tabs || []).filter(tab => /^https?:\/\//i.test(tab.url));
  chosen = new Set(tabs.filter(tab => chosen.has(tab.id)).map(tab => tab.id));
  if (!loadedTabs) {
    const active = tabs.find(tab => tab.active);
    if (active) chosen.add(active.id);
    loadedTabs = true;
  }
  renderScope();
}

function setBusy(busy) {
  sending = busy;
  for (const id of ["run", "approve", "deny", "stop", "resume", "new-task"]) byId(id).disabled = busy;
}

async function perform(type, fields = {}) {
  if (sending) return;
  setBusy(true);
  try {
    const reply = await task(type, fields);
    if (reply.state) renderTask(reply.state);
    else await refreshTask();
  } finally {
    setBusy(false);
  }
}

function renderTask(state) {
  if (!state) return;
  taskState = state;
  const active = activeStates.has(state.status);
  if (active) displayingResult = true;
  const show = Boolean(states[state.status]) && displayingResult;
  byId("compose").hidden = show;
  byId("activity").hidden = !show;
  if (!show) return;
  byId("task-status").textContent = states[state.status];
  byId("task-title").textContent = state.goal || "브라우저 작업";
  byId("task-message").textContent = state.message || "";
  byId("review").hidden = state.status !== "review";
  byId("review-message").textContent = state.pending?.message || state.message || "";
  byId("resume-form").hidden = state.status !== "waiting";
  byId("stop").hidden = !active;
  byId("new-task").hidden = active;
  if (lastStatus !== state.status && state.status === "waiting") byId("resume-input").value = "";
  lastStatus = state.status;
  const logs = state.log || [];
  const signature = JSON.stringify(logs);
  if (signature === lastLog) return;
  lastLog = signature;
  const events = byId("events");
  const nearEnd = events.scrollHeight - events.clientHeight - events.scrollTop < 35;
  events.replaceChildren(...logs.map(entry => {
    const li = document.createElement("li");
    const time = document.createElement("time");
    const date = new Date(entry.at);
    if (!Number.isNaN(date.getTime())) {
      time.dateTime = date.toISOString();
      time.textContent = date.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false });
    }
    const message = document.createElement("span");
    message.textContent = entry.text;
    li.append(time, message);
    return li;
  }));
  if (nearEnd) events.scrollTop = events.scrollHeight;
}

async function refreshTask() {
  const { state } = await task("state");
  renderTask(state);
}

function updateConnection() {
  const service = providerState?.provider;
  byId("provider-name").textContent = service && providerState.connected[service] ?
    names[service] + " · " + providerState.model : "연결 필요";
}

function providerScreen() {
  const service = byId("provider").value;
  const linked = !!providerState?.connected?.[service];
  byId("model").value = providerState?.models?.[service] || "";
  byId("api-key").value = "";
  byId("api-section").hidden = service === "chatgpt";
  byId("login-section").hidden = service !== "chatgpt" || linked;
  byId("logout").hidden = !linked;
  byId("connection-label").textContent = linked ? "연결됨" : "연결 전";
  byId("api-hint").textContent = linked ? "키를 교체할 때만 입력하세요." : "선택한 서비스에서 발급받은 키를 입력하세요.";
}

async function syncProvider(selectActive = false) {
  providerState = await native("status").promise;
  updateConnection();
  if (selectActive && providerState?.provider) byId("provider").value = providerState.provider;
  providerScreen();
}

async function openSettings() {
  editingSettings = true;
  byId("workspace").hidden = true;
  byId("settings").hidden = false;
  byId("settings-open").hidden = true;
  byId("settings-message").textContent = "";
  byId("settings-close").focus();
  await syncProvider(true);
}

function closeSettings() {
  if (loginId) { tell("로그인을 마치거나 취소한 뒤 돌아가세요."); return; }
  editingSettings = false;
  byId("api-key").value = "";
  byId("settings").hidden = true;
  byId("workspace").hidden = false;
  byId("settings-open").hidden = false;
  byId("settings-open").focus();
}

function lockSettings(locked) {
  for (const id of ["provider", "model", "api-key", "save-provider", "logout", "login", "settings-close"]) byId(id).disabled = locked;
}

bind("scope-toggle", "click", () => setExpanded(byId("scope").hidden));
bind("reload-tabs", "click", async () => { await refreshTabs(); setExpanded(true); });
bind("settings-open", "click", openSettings);
bind("provider-edit", "click", openSettings);
bind("settings-close", "click", closeSettings);
bind("provider", "change", () => { byId("settings-message").textContent = ""; providerScreen(); });
bind("task-form", "submit", async e => {
  e.preventDefault();
  const goal = byId("goal").value.trim();
  if (!goal) { byId("goal").focus(); return; }
  if (!chosen.size) { setExpanded(true); throw new Error("작업할 탭을 한 개 이상 선택해 주세요."); }
  await syncProvider();
  if (!providerState?.connected?.[providerState.provider]) {
    await openSettings();
    byId("settings-message").textContent = "먼저 모델을 연결해 주세요. 입력한 작업은 유지됩니다.";
    return;
  }
  displayingResult = true;
  await perform("start", { goal, tabIds: [...chosen] });
});
bind("approve", "click", () => perform("approve", { requestId: taskState.pending?.id }));
bind("deny", "click", () => perform("deny", { requestId: taskState.pending?.id }));
bind("stop", "click", () => perform("stop"));
bind("resume-form", "submit", async e => {
  e.preventDefault();
  await perform("resume", { text: byId("resume-input").value.trim() });
});
bind("new-task", "click", async () => {
  displayingResult = false;
  renderTask(taskState);
  byId("goal").value = "";
  byId("goal").focus();
  await refreshTabs();
});
bind("login", "click", async () => {
  const login = native("login", { provider: "chatgpt" });
  loginId = login.id;
  lockSettings(true);
  byId("cancel-login").hidden = false;
  byId("settings-message").textContent = "열린 인증 창에서 ChatGPT 로그인을 완료하세요.";
  try {
    providerState = await login.promise;
    updateConnection();
    providerScreen();
    byId("settings-message").textContent = "ChatGPT에 연결했습니다. 사용할 모델을 확인한 뒤 저장하세요.";
  } catch (error) {
    byId("settings-message").textContent = "";
    throw error;
  } finally {
    loginId = undefined;
    byId("cancel-login").hidden = true;
    lockSettings(false);
  }
});
bind("cancel-login", "click", async () => { if (loginId) await native("cancel", { targetId: loginId }).promise; });
bind("provider-form", "submit", async e => {
  e.preventDefault();
  const provider = byId("provider").value;
  const model = byId("model").value.trim();
  const apiKey = byId("api-key").value.trim();
  if (!apiKey && !providerState?.connected?.[provider]) {
    throw new Error(provider === "chatgpt" ? "먼저 ChatGPT에 로그인해 주세요." : "API 키를 입력해 주세요.");
  }
  lockSettings(true);
  try {
    const fields = { provider };
    if (model) fields.model = model;
    if (apiKey && provider !== "chatgpt") fields.apiKey = apiKey;
    providerState = await native("configure", fields).promise;
    updateConnection();
    providerScreen();
    byId("settings-message").textContent = names[provider] + " 모델을 선택했습니다.";
  } finally { lockSettings(false); }
});
bind("logout", "click", async () => {
  lockSettings(true);
  try {
    providerState = await native("logout", { provider: byId("provider").value }).promise;
    updateConnection();
    providerScreen();
    byId("settings-message").textContent = "이 브라우저의 모델 연결을 해제했습니다.";
  } finally { lockSettings(false); }
});

chrome.runtime.onMessage.addListener(message => {
  if (message?.channel === "exceed-update") renderTask(message.state);
});
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && editingSettings && !loginId) closeSettings();
});
const openSettingsOnLoad = location.hash === "#settings";
const initial = await Promise.allSettled([refreshTabs(), refreshTask(), openSettingsOnLoad ? openSettings() : syncProvider(true)]);
for (const result of initial) {
  if (result.status === "rejected") tell(result.reason?.message || String(result.reason));
}
