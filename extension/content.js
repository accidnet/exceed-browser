(function installExceedContent() {
  if (globalThis.__exceedContentLoaded) return;
  globalThis.__exceedContentLoaded = true;
  const docKey = crypto.randomUUID();
  let targets = new Map();
  let version = 0;
  const trim = (value, limit = 160) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, limit);
  const secrets = /password|passcode|one.time|cc-(?:number|csc|exp)|credit.?card|card.?number|otp\b|\bcvv\b|\bcvc\b|비밀번호|인증\s*(?:번호|코드)|보안\s*코드|카드\s*번호|주민등록|recovery.?code|api.?key|access.?token/i;
  const manually = /(?:결제|구매\s*확정|주문\s*(?:하기|완료|확정)|바로\s*구매|송금|이체|회원\s*탈퇴|checkout|check out|place order|buy now|pay now|confirm purchase|transfer money|delete account)/i;
  const writing = /(?:삭제|보내기|발송|게시|공유|등록|수정|제출|업로드|구독|초대|전송|remove|delete|discard|publish|send\b|submit\b|share\b|invite|upload|subscribe|sign up)/i;
  const ordinary = /(?:검색|찾기|더\s*보기|닫기|펼치기|접기|필터|다음|이전|지도|상세|목록|보관함|내\s*장소|즐겨찾기|찜|저장|장바구니|담기|카트|수량|옵션|선택|search|find|show more|load more|next|previous|back|close|open|filter|sort|view|details|list|favorites?|bookmarks?|save|add to (?:cart|bag)|quantity|choose|select)/i;
  function inView(el) {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth
      && getComputedStyle(el).visibility === 'visible';
  }
  const editable = 'input,textarea,select,[contenteditable]:not([contenteditable=false]),[role=textbox]';
  function publicLabelText(el) {
    if (!el || el.matches(editable)) return '';
    // innerText on an ancestor also includes contenteditable and ARIA textbox values.
    // Exclude whole editable subtrees at every depth, including referenced labels.
    if (!el.querySelector(editable)) return trim(el.innerText || el.textContent);
    const walk = document.createTreeWalker(el,NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,{
      acceptNode(node) {
        if (node.nodeType === Node.ELEMENT_NODE && node.matches(editable + ',script,style,[hidden],[aria-hidden=true]')) return NodeFilter.FILTER_REJECT;
        return node.nodeType === Node.TEXT_NODE ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      }
    });
    let out = '';
    while (walk.nextNode() && out.length < 160) out += ' ' + walk.currentNode.nodeValue;
    return trim(out);
  }
  function label(el) {
    const ids = (el.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean);
    const labelled = ids.map(id => publicLabelText(el.getRootNode().getElementById?.(id))).join(' ').trim();
    return trim(el.getAttribute('aria-label') || labelled || publicLabelText(el.labels?.[0]) || el.getAttribute('placeholder')
      || el.getAttribute('alt') || el.getAttribute('title') || (el.matches('input[type=submit],input[type=button]') ? el.value : '')
      || publicLabelText(el) || el.querySelector('img[alt]')?.alt || el.name || el.id);
  }
  function privateField(el) {
    const field = el.closest('input,textarea,select,[contenteditable],[role=textbox],label');
    if (!field) return false;
    return field.matches('input[type=password],input[type=file],input[type=hidden]') ||
      secrets.test([field.type, field.autocomplete, field.id, field.name, label(field)].join(' ')) ||
      getComputedStyle(field).webkitTextSecurity === 'disc';
  }
  function control(el) {
    if (el.matches('select')) return 'select';
    if (el.matches('input:not([type]),input:is([type=text],[type=search],[type=url],[type=tel],[type=email],[type=number]),textarea,[role=textbox]') || el.isContentEditable) return 'field';
    if (el.matches('a[href]')) return 'link';
    if (el.matches('button,summary,input:is([type=submit],[type=button],[type=checkbox],[type=radio]),[onclick],[tabindex]:not([tabindex="-1"]),[role=button],[role=link],[role=combobox],[role=tab],[role=option],[role=checkbox],[role=radio],[role=menuitem],[role=switch]')) return 'button';
    if (getComputedStyle(el).cursor === 'pointer' && (!el.parentElement || getComputedStyle(el.parentElement).cursor !== 'pointer')) return 'button';
    if (el.scrollHeight > el.clientHeight + 32 && el.clientHeight > 64 && /auto|scroll/.test(getComputedStyle(el).overflowY)) return 'scroll';
    return '';
  }
  function actionRisk(el, type) {
    const name = label(el);
    const form = el.form || el.closest('form');
    const formName = form ? (form.getAttribute('aria-label') || form.getAttribute('action') || '') : '';
    const submitter = el.matches('button:not([type]),[type=submit],[type=image]') || (type === 'press' && el.matches('input,button'));
    if (form && submitter) {
      const submitButtons = Array.from(form.elements).filter(button => button.matches('button:not([type]),[type=submit],[type=image]'));
      const submitNames = submitButtons.map(button => [label(button), button.getAttribute('formaction')].join(' ')).join(' ');
      if (manually.test(submitNames + ' ' + formName)) return 'manual';
      if (writing.test(submitNames)) return 'review';
    }
    if (manually.test(name + ' ' + formName)) return 'manual';
    if (writing.test(name)) return 'review';
    if (type === 'press' && form && !/search|검색/i.test(name + ' ' + formName + ' ' + el.type + ' ' + (form.getAttribute('role') || ''))) return 'review';
    if (type === 'click' && !ordinary.test(name) && !el.matches('a[href],select,input,textarea,summary,[role=tab],[role=option],[role=combobox],[role=radio],[role=checkbox]') && !el.isContentEditable) return 'review';
    return 'ordinary';
  }
  function safeText(text) {
    return trim(text, 750)
      .replace(/\b(?:sk-|ghp_|github_pat_|Bearer\s+)[A-Za-z0-9_.-]{12,}/gi, '[비공개]')
      .replace(/\b(?:\d[ -]?){13,19}\b/g, '[비공개]');
  }
  function snapshot() {
    targets = new Map();
    version++;
    const elements = [], lines = [], seen = new Set();
    let visited = 0, characters = 0;
    // Include open shadow roots but read each frame separately through the browser.
    const roots = [document.body].filter(Boolean);
    for (const root of roots) {
      const walk = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          if (node.nodeType === Node.ELEMENT_NODE &&
            (node.matches('script,style,template,noscript,option,[hidden],[aria-hidden=true]') || privateField(node))) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
      });
      while (walk.nextNode() && ++visited <= 32000) {
        const node = walk.currentNode;
        if (node.nodeType === Node.TEXT_NODE) {
          if (characters >= 9000 || !node.parentElement || node.parentElement.closest(editable) || !inView(node.parentElement)) continue;
          const value = safeText(node.nodeValue);
          if (value && !seen.has(value)) { lines.push(value); seen.add(value); characters += value.length; }
          continue;
        }
        if (node.shadowRoot) roots.push(node.shadowRoot);
        if (elements.length >= 220 || !inView(node) || node.disabled || node.getAttribute('aria-disabled') === 'true') continue;
        const kind = control(node);
        if (!kind) continue;
        const id = version + '-' + (elements.length + 1);
        const name = label(node);
        targets.set(id, {el: node, name, kind});
        const item = {id, kind, label: safeText(name)};
        if (kind === 'select') item.options = Array.from(node.options).slice(0, 60).map(opt => trim(opt.label));
        if (node.matches('input[type=checkbox],input[type=radio]')) item.checked = node.checked;
        if (node.hasAttribute('aria-pressed')) item.pressed = node.getAttribute('aria-pressed');
        if (kind === 'scroll') item.offset = Math.round(node.scrollTop);
        elements.push(item);
      }
      if (visited > 32000) break;
    }
    return {docKey, title: safeText(document.title), text: lines.join('\n').slice(0, 9000), elements, scroll: Math.round(scrollY)};
  }
  function inspect(action) {
    if (action.docKey !== docKey) throw Error('페이지가 바뀌었습니다. 화면을 다시 확인합니다.');
    if (!action.target && action.type === 'scroll') return {risk: 'ordinary', name: '페이지'};
    const target = targets.get(action.target);
    if (!target || !target.el.isConnected || !inView(target.el) || target.el.disabled || privateField(target.el) || label(target.el) !== target.name)
      throw Error('대상이 바뀌었습니다. 화면을 다시 확인합니다.');
    const {el, name, kind} = target;
    if (action.type === 'fill' && (kind !== 'field' || el.readOnly)) throw Error('편집할 수 없는 항목입니다.');
    if (action.type === 'select' && kind !== 'select') throw Error('선택 목록이 아닙니다.');
    if (action.type === 'press' && !['field','select','button','link'].includes(kind)) throw Error('키를 누를 수 없는 항목입니다.');
    if (action.type === 'press' && !['Enter','Escape','ArrowDown','ArrowUp'].includes(action.key)) throw Error('지원하지 않는 키입니다.');
    if (el.matches('a[href]') && !['https:', 'http:'].includes(el.protocol)) throw Error('이 링크는 직접 열어 주세요.');
    return {risk: actionRisk(el, action.type), name: safeText(name) || kind};
  }
  function apply(action) {
    const info = inspect(action);
    if (info.risk === 'manual' || (info.risk === 'review' && !action.approved)) throw Error('사용자 확인이 필요합니다.');
    const el = targets.get(action.target)?.el;
    switch (action.type) {
      case 'click':
        el.focus({preventScroll: true});
        el.click();
        break;
      case 'fill': {
        const text = String(action.text || '').slice(0, 4000);
        el.focus();
        if (el.isContentEditable) el.textContent = text;
        else {
          const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
          if (!setter || !('value' in el)) throw Error('입력할 수 없는 항목입니다.');
          setter.call(el, text);
        }
        el.dispatchEvent(new InputEvent('input', {bubbles:true, composed:true, inputType:'insertReplacementText', data:text}));
        el.dispatchEvent(new Event('change', {bubbles:true}));
        break;
      }
      case 'select': {
        const opt = Array.from(el.options).find(option => !option.disabled && (option.label === action.text || option.value === action.text));
        if (!opt) throw Error('목록에서 선택 항목을 찾을 수 없습니다.');
        el.value = opt.value;
        for (const type of ['input','change']) el.dispatchEvent(new Event(type, {bubbles:true}));
        break;
      }
      case 'press': {
        el.focus();
        const init = {key:action.key,code:action.key,bubbles:true,cancelable:true,composed:true};
        const allowed = el.dispatchEvent(new KeyboardEvent('keydown', init));
        if (allowed && action.key === 'Enter' && el.form && el.matches('input:not([type=button]):not([type=submit])')) {
          const button = Array.from(el.form.elements).find(control => !control.disabled && control.matches('button:not([type]),[type=submit],[type=image]'));
          el.form.requestSubmit(button);
        }
        el.dispatchEvent(new KeyboardEvent('keyup', init));
        break;
      }
      case 'scroll': {
        let container = el;
        while (container && !(container.scrollHeight > container.clientHeight + 8 && /auto|scroll/.test(getComputedStyle(container).overflowY))) container = container.parentElement;
        const delta = Math.round((container?.clientHeight || innerHeight) * 0.78) * (action.direction === 'up' ? -1 : 1);
        (container || window).scrollBy({top:delta,behavior:'instant'});
        break;
      }
      default: throw Error('지원하지 않는 작업입니다.');
    }
    return {name:info.name};
  }
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (sender.id !== chrome.runtime.id || msg?.channel !== 'exceed-document') return;
    try {
      if (msg.origin !== location.origin) throw Error('사이트가 바뀌었습니다.');
      const result = msg.type === 'snapshot' ? snapshot() : msg.type === 'inspect' ? inspect(msg.action) : apply(msg.action);
      reply({ok:true,result});
    } catch (e) { reply({ok:false,error:e.message}); }
  });
})();
