const byId = id => document.getElementById(id);
const windowId = (await chrome.windows.getCurrent()).id;
const providerSelect = byId('search-provider');
const searchPreference = 'exceed.newTab.searchProvider';
const providers = {
  duckduckgo: ['https://duckduckgo.com/', 'q'],
  naver: ['https://search.naver.com/search.naver', 'query'],
  google: ['https://www.google.com/search', 'q']
};
function setProvider(value) {
  providerSelect.value = value === 'chromium' || Object.hasOwn(providers, value) ? value : 'duckduckgo';
  byId('search-hint').hidden = providerSelect.value !== 'chromium';
}
const stored = await chrome.storage.local.get(searchPreference);
setProvider(stored[searchPreference]);
providerSelect.onchange = () => {
  setProvider(providerSelect.value);
  chrome.storage.local.set({ [searchPreference]: providerSelect.value }).catch(showError);
};
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && searchPreference in changes) setProvider(changes[searchPreference].newValue);
});
function showError(error) {
  byId('status').textContent = error.message || String(error);
}
byId('settings').onclick = () => location.assign(chrome.runtime.getURL('panel.html#settings'));
byId('assistant').onclick = () => chrome.sidePanel.open({windowId}).catch(error => {
  byId('status').textContent = '패널을 열 수 없습니다. 도구 모음에서 Exceed를 선택하세요. ' + error.message;
});
byId('search-settings').onclick = () => chrome.tabs.create({url: 'chrome://settings/searchEngines'}).catch(showError);
document.querySelectorAll('[data-page]').forEach(button => {
  button.onclick = () => chrome.tabs.update({url: 'chrome://' + button.dataset.page + '/'}).catch(showError);
});
function webAddress(text) {
  const hasProtocol = /^https?:\/\//i.test(text);
  const looksLikeHost = /^(localhost|[\w\p{L}-]+(?:\.[\w\p{L}-]+)+|\[[\da-f:]+\])(?::\d+)?(?:[/?#]\S*)?$/iu.test(text);
  if (!hasProtocol && !looksLikeHost) return null;
  try { return new URL(hasProtocol ? text : 'https://' + text); }
  catch { return null; }
}
byId('search').onsubmit = event => {
  event.preventDefault();
  const text = byId('query').value.trim();
  if (!text) return;
  const address = webAddress(text);
  if (address) return location.assign(address.href);
  if (providerSelect.value === 'chromium') {
    chrome.search.query({text, disposition:'CURRENT_TAB'}).catch(showError);
    return;
  }
  const [endpoint, key] = providers[providerSelect.value];
  const url = new URL(endpoint);
  url.searchParams.set(key, text);
  location.assign(url.href);
};
