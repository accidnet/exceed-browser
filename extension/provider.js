/** Native messages stay on the extension/host channel and never enter a web page. */
export function decide({ instructions, signal, ...context }) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error('작업이 중지되었습니다.'));
    const port = chrome.runtime.connectNative('com.exceed.browser');
    const id = crypto.randomUUID();
    let settled = false;
    function finish(error, value) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      port.disconnect();
      if (error) reject(error);
      else resolve(value);
    }
    const abort = () => finish(new Error('작업이 중지되었습니다.'));
    const timer = setTimeout(() => finish(new Error('모델 응답 시간이 초과되었습니다.')), 150000);
    signal.addEventListener('abort', abort, {once: true});
    port.onDisconnect.addListener(() => {
      const detail = chrome.runtime.lastError?.message;
      finish(new Error(detail || '모델 연결이 종료되었습니다.'));
    });
    port.onMessage.addListener(reply => {
      if (reply.id !== id) return;
      if (!reply.ok) return finish(new Error(reply.error || '모델 호출에 실패했습니다.'));
      try {
        let raw = reply.result.text.trim().replace(/^\x60\x60\x60(?:json)?\s*/i, '').replace(/\s*\x60\x60\x60$/, '');
        finish(null, JSON.parse(raw));
      } catch {
        finish(new Error('모델이 올바른 작업 형식을 반환하지 않았습니다.'));
      }
    });
    port.postMessage({id, type: 'generate', system: instructions, input: JSON.stringify(context)});
  });
}
