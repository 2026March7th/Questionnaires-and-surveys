'use strict';

const t = T[lang];
const isVote = kind === 'vote';
const itemId = urlParams.get('id');
const endpoint = 'item/' + encodeURIComponent(itemId);
const container = $(kind + 'Container');
const area = $(isVote ? 'questionsArea' : 'questionArea');
const actions = container.querySelector('.actions');
const answers = Object.create(null);
const otherTexts = Object.create(null);
let requestId = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
let item, accessToken, busy = false, currentQ = 0;
const kindName = { 'zh-CN': ['问卷', '投票'], 'zh-TW': ['問卷', '投票'], en: ['Survey', 'Poll'] }[lang][isVote ? 1 : 0];
for (const label of document.querySelectorAll('.form-kind span')) label.textContent = kindName;

const messages = {
  'zh-CN': {
    remember: '在本标签页暂存答案和用户名，提交成功后清除', saved: '进度已暂存',
    restored: '已恢复上次作答进度', cannotSave: '当前浏览器无法暂存，请勿刷新页面',
    missing: '请完成第 {0} 题',
    loading: '加载中…', network: '请求失败，请重试', input: '请输入', votes: '票',
    duplicate: '该用户名已经提交过', invalid: '请检查答案',
    stale: '项目已更新或授权已过期，请刷新页面', rate: '尝试次数过多，请稍后再试'
  },
  'zh-TW': {
    remember: '在本分頁暫存答案和使用者名稱，提交成功後清除', saved: '進度已暫存',
    restored: '已還原上次作答進度', cannotSave: '目前瀏覽器無法暫存，請勿重新整理',
    missing: '請完成第 {0} 題',
    loading: '載入中…', network: '請求失敗，請重試', input: '請輸入', votes: '票',
    duplicate: '該用戶名已經提交過', invalid: '請檢查答案',
    stale: '項目已更新或授權已過期，請重新整理', rate: '嘗試次數過多，請稍後再試'
  },
  en: {
    remember: 'Save answers and username in this tab until submitted', saved: 'Progress saved',
    restored: 'Progress restored', cannotSave: 'Unable to save in this browser. Keep this page open.',
    missing: 'Please answer question {0}.',
    loading: 'Loading…', network: 'Request failed. Please try again.', input: 'Your answer', votes: 'votes',
    duplicate: 'This username has already submitted a response.', invalid: 'Check your answers.',
    stale: 'The form changed or access expired. Please refresh.', rate: 'Too many attempts. Please try again later.'
  }
}[lang];

// 仅在参与者勾选后写入当前标签页，项目密码和登录凭据不进入暂存内容。
const progressKey = 'response-draft:v1:' + itemId;
let pendingSave;

function forgetProgress() {
  clearTimeout(pendingSave);
  $('rememberProgress').checked = false;
  $('progressNote').textContent = '';
  try { sessionStorage.removeItem(progressKey); } catch {}
}

function saveProgress() {
  clearTimeout(pendingSave);
  if (!item || !$('rememberProgress').checked) return;
  try {
    sessionStorage.setItem(progressKey, JSON.stringify({
      version: item.version, requestId, answers, otherTexts, currentQ,
      username: item.requireUsername ? $('usernameInput').value : '',
      expires: Date.now() + 24 * 60 * 60 * 1000
    }));
    $('progressNote').textContent = messages.saved;
  } catch {
    forgetProgress();
    $('progressNote').textContent = messages.cannotSave;
  }
}

function setupProgress() {
  const checkbox = $('rememberProgress');
  checkbox.checked = false;
  $('rememberLabel').textContent = messages.remember;
  checkbox.onchange = () => checkbox.checked ? saveProgress() : forgetProgress();
  container.addEventListener('input', event => {
    if (event.target === checkbox || !checkbox.checked) return;
    clearTimeout(pendingSave);
    pendingSave = setTimeout(saveProgress, 200);
  });
  window.addEventListener('pagehide', saveProgress);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) saveProgress();
  });
  try {
    const value = sessionStorage.getItem(progressKey);
    if (!value) return;
    const saved = JSON.parse(value);
    if (saved.version !== item.version || !(saved.expires > Date.now()) ||
      !/^[a-f0-9]{32}$/.test(saved.requestId) || !Number.isInteger(saved.currentQ) ||
      saved.currentQ < 0 || saved.currentQ >= item.questions.length) return forgetProgress();
    for (const q of item.questions) {
      const answer = saved.answers[q.id];
      if (answer === undefined) continue;
      const validIndex = i => Number.isInteger(i) && i >= 0 && i < q.options.length;
      if (q.type === 'text' ? typeof answer !== 'string' : q.type === 'single' ? !validIndex(answer) :
        !Array.isArray(answer) || !answer.every(validIndex)) return forgetProgress();
    }
    for (const q of item.questions) {
      if (saved.answers[q.id] !== undefined) answers[q.id] = saved.answers[q.id];
      if (typeof saved.otherTexts?.[q.id] === 'string') otherTexts[q.id] = saved.otherTexts[q.id];
    }
    if (item.requireUsername) $('usernameInput').value = saved.username || '';
    currentQ = saved.currentQ;
    requestId = saved.requestId;
    checkbox.checked = true;
    $('progressNote').textContent = messages.restored;
  } catch {
    forgetProgress();
  }
}

function errorText(error) {
  if (['CLOSED', 'SCHEDULED', 'ENDED', 'FULL'].includes(error.code)) return collectionLabels[lang][error.code.toLowerCase()];
  return ({
    WRONG_PASSWORD: t.pwdError, LOCKED: messages.stale, STALE_ITEM: messages.stale,
    NOT_FOUND: t.notFound, IP_LIMIT: t.errorLimit, DUPLICATE_USERNAME: messages.duplicate,
    REQUIRED: t.errorRequired, USERNAME_REQUIRED: t.usernameRequired, RATE_LIMIT: messages.rate,
    ALREADY_SUBMITTED: { 'zh-CN': '这份表单已提交', 'zh-TW': '這份表單已提交', en: 'This form has already been submitted.' }[lang],
    MAX_VOTES: messages.invalid, INVALID_ANSWER: messages.invalid
  })[error.code] || messages.network;
}

const errorBox = $('error');
let invalidField;

function displayError(message, element = errorBox) {
  if (element === errorBox && invalidField) {
    invalidField.removeAttribute('aria-invalid');
    invalidField.removeAttribute('aria-errormessage');
    invalidField = null;
    actions.after(errorBox);
  }
  if (!message && !element.textContent) return;
  element.textContent = message;
  element.classList.toggle('show', !!message);
}

function fieldError(message, field, anchor = field) {
  displayError('');
  invalidField = field;
  field.setAttribute('aria-invalid', 'true');
  field.setAttribute('aria-errormessage', 'error');
  anchor.after(errorBox);
  field.focus({ preventScroll: true });
  errorBox.textContent = message;
  errorBox.classList.add('show');
  errorBox.scrollIntoView({ block: 'nearest' });
}

function setBusy(value) {
  busy = value;
  container.inert = value;
  container.setAttribute('aria-busy', String(value));
  $('pwdGateBtn').disabled = value;
  $(isVote ? 'btnSubmit' : 'btnNext').disabled = value;
}

// 很长的一页切换后，浏览器会保留原滚动位置。将阅读位置移到新内容的开头。
function focusHeading(element) {
  element.tabIndex = -1;
  element.focus({ preventScroll: true });
  element.scrollIntoView({ block: 'nearest' });
}

function goHomeNow() {
  location.href = 'index.html?lang=' + lang;
}

function notice(message, success = false) {
  container.style.display = 'none';
  $('pwdGate').style.display = 'none';
  $('modal').innerHTML = '<div class="modal-icon ' + (success ? 'success' : 'error') + '">' +
    (success ? '✓' : '!') + '</div><p>' + escHtml(message) + '</p>' +
    '<p class="countdown" id="countdownText"></p><button class="btn btn-primary" style="margin-top:16px">' +
    t.backHome + '</button>';
  $('modal').querySelector('button').onclick = goHomeNow;
  $('modalOverlay').classList.add('show');
  focusHeading($('modal'));
  if (success) {
    let seconds = 5;
    $('countdownText').textContent = t.redirecting.replace('{0}', seconds);
    const timer = setInterval(() => {
      if (--seconds <= 0) {
        clearInterval(timer);
        goHomeNow();
      } else {
        $('countdownText').textContent = t.redirecting.replace('{0}', seconds);
      }
    }, 1000);
  }
}

function headers() {
  return accessToken ? { 'X-Item-Token': accessToken } : {};
}

async function load() {
  if (!itemId) return notice(t.notFound);
  $('loading').textContent = messages.loading;
  try {
    const data = await api(endpoint);
    if (data.type !== kind) return notice(t.notFound);
    if (data.locked) {
      $('pwdGate').style.display = 'block';
      $('pwdGateTitle').textContent = t.pwdGateTitle;
      $('pwdGateInput').placeholder = t.pwdGatePlaceholder;
      $('pwdGateInput').setAttribute('aria-label', t.pwdGatePlaceholder);
      $('pwdGateBtn').textContent = t.pwdGateBtn;
      $('pwdGateInput').focus();
    } else {
      show(data);
    }
  } catch (error) {
    notice(errorText(error));
  } finally {
    $('loading').hidden = true;
  }
}

async function checkPwd() {
  if (busy) return;
  const password = $('pwdGateInput').value;
  if (!password) return displayError(t.pwdError, $('pwdGateError'));
  setBusy(true);
  try {
    const data = await api(endpoint + '/unlock', { password });
    accessToken = data.accessToken;
    $('pwdGateInput').value = '';
    show(data);
  } catch (error) {
    displayError(errorText(error), $('pwdGateError'));
  } finally {
    setBusy(false);
  }
}

function show(data) {
  if (data.state && data.state !== 'open') {
    notice(stateLabel(data));
    const back = $('modal').querySelector('button');
    back.textContent = collectionLabels[lang].backToList;
    back.onclick = () => { location.href = '/select.html?lang=' + lang; };
    if (data.state === 'scheduled' && Number.isFinite(data.serverTime)) {
      const delay = Date.parse(data.startsAt) - data.serverTime;
      if (Number.isFinite(delay)) {
        setTimeout(() => location.reload(), Math.min(2147483647, Math.max(1000, delay + 100)));
      }
    }
    return;
  }
  if (data.type !== kind || !data.questions?.length) return notice(t.notFound);
  item = data;
  $('pwdGate').style.display = 'none';
  document.title = $(kind + 'Title').textContent = item.title;
  $(kind + 'Desc').textContent = item.description || '';
  if (item.endsAt) {
    const deadline = document.createElement('div');
    deadline.textContent = stateLabel(item);
    deadline.className = 'deadline';
    $(kind + 'Desc').append(deadline);
  }
  if (item.requireUsername) {
    $('usernameField').style.display = 'block';
    $('usernameInput').placeholder = t.usernamePlaceholder;
    $('usernameInput').oninput = () => { if (invalidField === $('usernameInput')) displayError(''); };
    $('usernameField').querySelector('label').textContent = t.usernameLabel;
  }
  setupProgress();
  container.style.display = 'block';
  if (isVote) {
    area.replaceChildren(...item.questions.map(renderQuestion));
    $('btnSubmit').textContent = t.submit;
    if (item.showResultsBefore) {
      const preview = document.createElement('button');
      preview.className = 'btn btn-secondary';
      preview.textContent = t.viewResults;
      preview.onclick = previewResults;
      actions.append(preview);
    }
  } else {
    $('btnPrev').textContent = t.prev;
    renderStep();
  }
}

function renderQuestion(q, index) {
  const box = document.createElement('div');
  box.className = isVote ? 'vote-item' : 'question';
  const title = escHtml(q.text) + (q.required === false ? '' :
    '<span class="' + box.className + '-required">*</span>');
  box.innerHTML = isVote ?
    '<div class="vote-item-header"><div class="vote-item-num">' + (index + 1) +
      '</div><div class="vote-item-text">' + title + '</div></div>' :
    '<div class="question-num" id="pageIndicator">' + t.page.replace('{0}', index + 1).replace('{1}', item.questions.length) +
      '</div><h2 class="question-text" aria-describedby="pageIndicator">' + title + '</h2>';
  const hintText = choiceHint(q, lang);
  if (hintText) {
    const hint = document.createElement('div');
    hint.className = 'question-hint';
    hint.textContent = hintText;
    box.append(hint);
  }
  const input = document.createElement(q.type === 'text' ? 'textarea' : 'input');
  input.setAttribute('aria-label', q.text);
  input.maxLength = 100000;
  if (q.type === 'text') {
    input.rows = 3;
    input.id = 'textInput_' + q.id;
    input.className = 'text-input';
    input.value = answers[q.id] || '';
    input.placeholder = messages.input;
    input.oninput = () => { answers[q.id] = input.value; displayError(''); };
    box.append(input);
    return box;
  }

  const choices = document.createElement('div');
  choices.className = isVote ? 'candidates' : 'options';
  const multiple = q.type === 'multiple';
  input.id = 'otherInput_' + q.id;
  input.className = 'other-input';
  input.value = otherTexts[q.id] || '';
  input.placeholder = t.otherPlaceholder;
  input.oninput = () => { otherTexts[q.id] = input.value; };
  const picked = new Set(multiple ? answers[q.id] : []);
  const selected = i => multiple ? picked.has(i) : answers[q.id] === i;
  const otherOptions = new Set();
  const buttons = [];

  function updateChoice(i) {
    const button = buttons[i];
    const on = selected(i);
    button.classList.toggle('selected', on);
    button.setAttribute('aria-pressed', String(on));
    if (isOther(q.options[i])) {
      if (on) otherOptions.add(i);
      else otherOptions.delete(i);
    }
  }

  function updateOther() {
    const showOther = otherOptions.size > 0;
    input.classList.toggle('show', showOther);
    if (!showOther) {
      input.value = '';
      delete otherTexts[q.id];
    }
  }

  q.options.forEach((option, i) => {
    const button = document.createElement('button');
    button.className = isVote ? 'candidate' : 'option';
    button.innerHTML = '<div class="' + (multiple ? 'check' : 'radio') + '"></div><span>' + escHtml(option) + '</span>';
    button.onclick = () => {
      displayError('');
      const previous = answers[q.id];
      if (multiple) {
        const list = answers[q.id] ||= [];
        if (selected(i)) {
          list.splice(list.indexOf(i), 1);
          picked.delete(i);
        } else if (isVote && q.maxVotes > 0 && list.length >= q.maxVotes) {
          return fieldError(choiceMessages[lang].full.replace('{0}', q.maxVotes), button);
        } else {
          list.push(i);
          picked.add(i);
        }
      } else if (q.required === false && selected(i)) {
        delete answers[q.id];
      } else {
        answers[q.id] = i;
      }
      // 长列表仅更新发生变化的选项，保持其他按钮和焦点不动。
      if (!multiple && Number.isInteger(previous) && previous !== i) updateChoice(previous);
      updateChoice(i);
      updateOther();
      saveProgress();
      if (selected(i) && isOther(option)) input.focus();
    };
    buttons.push(button);
    choices.append(button);
    updateChoice(i);
  });
  updateOther();
  box.append(choices, input);
  return box;
}

function renderStep() {
  const total = item.questions.length;
  $('progressFill').style.width = (currentQ + 1) / total * 100 + '%';
  $('btnPrev').style.display = currentQ ? 'inline-block' : 'none';
  $('btnNext').textContent = currentQ === total - 1 ? t.submit : t.next;
  area.replaceChildren(renderQuestion(item.questions[currentQ], currentQ));
  displayError('');
}

function answered(q) {
  const value = answers[q.id];
  if (q.type === 'text') return !!value?.trim();
  return q.type === 'multiple' ? !!value?.length : Number.isInteger(value);
}

function nextQuestion() {
  if (busy) return;
  const q = item.questions[currentQ];
  if (q.required !== false && !answered(q)) {
    return fieldError(t.errorRequired, area.querySelector('.option, .text-input'), area.querySelector('.question-text'));
  }
  if (currentQ === item.questions.length - 1) return submitAnswers();
  currentQ++;
  renderStep();
  focusHeading(area.querySelector('.question-text'));
  saveProgress();
}

function prevQuestion() {
  if (busy || !currentQ) return;
  currentQ--;
  renderStep();
  focusHeading(area.querySelector('.question-text'));
  saveProgress();
}

function submitVote() {
  const missing = item.questions.findIndex(q => q.required !== false && !answered(q));
  if (missing !== -1) {
    const first = area.children[missing].querySelector('button');
    first.scrollIntoView({ block: 'center' });
    return fieldError(messages.missing.replace('{0}', missing + 1), first,
      area.children[missing].querySelector('.vote-item-header'));
  }
  if (!item.questions.some(answered)) return displayError(t.errorRequired);
  return submitAnswers();
}

async function submitAnswers() {
  if (busy) return;
  const username = $('usernameInput').value.trim();
  if (item.requireUsername && !username) {
    $('usernameInput').scrollIntoView({ block: 'center' });
    return fieldError(t.usernameRequired, $('usernameInput'));
  }
  displayError('');
  saveProgress();
  const result = { answers: Object.create(null), username, requestId };
  for (const [id, value] of Object.entries(answers)) {
    result.answers[id] = otherTexts[id] ? { value, other: otherTexts[id] } : value;
  }
  setBusy(true);
  try {
    const saved = await api('submit/' + encodeURIComponent(itemId), { result, version: item.version }, headers());
    if (!saved.success) throw new Error();
    forgetProgress();
    if (isVote && saved.stats) renderResults(saved.stats, false);
    else notice(t.thanks, true);
  } catch (error) {
    if (error.code === 'DUPLICATE_USERNAME' || error.code === 'USERNAME_REQUIRED') {
      setBusy(false);
      fieldError(errorText(error), $('usernameInput'));
    } else displayError(errorText(error));
  } finally {
    setBusy(false);
  }
}

async function previewResults() {
  if (busy) return;
  setBusy(true);
  try {
    const latest = await api(endpoint, undefined, headers());
    if (!latest.stats || latest.version !== item.version) return displayError(messages.stale);
    renderResults(latest.stats, true);
  } catch (error) {
    displayError(errorText(error));
  } finally {
    setBusy(false);
  }
}

function renderResults(stats, preview) {
  displayError('');
  const panel = document.createElement('div');
  let html = '<h2 class="result-header">' + t.resultTitle + '</h2>';
  for (const q of item.questions) {
    html += '<div class="result-item"><div class="result-item-title">' + escHtml(q.text) + '</div>';
    q.options.forEach((option, i) => {
      const count = stats.counts[q.id][i];
      const pct = stats.total ? Math.round(count / stats.total * 100) : 0;
      const unit = lang === 'en' && count === 1 ? 'vote' : messages.votes;
      html += '<div class="bar-wrap"><div class="bar-label">' + escHtml(option) +
        '</div><div class="bar-numbers"><span class="bar-count">' + count + ' ' + unit + '</span>' + pct +
        '%</div><div class="bar-bg" aria-hidden="true"><div class="bar-fill" style="width:' + pct + '%"></div></div></div>';
    });
    html += '</div>';
  }
  const total = lang === 'en' && stats.total === 1 ? '1 person voted' : t.total.replace('{0}', stats.total);
  panel.innerHTML = html + '<div class="result-total">' + total + '</div><div class="result-actions">' +
    '<button class="btn btn-primary">' + t.backHome + '</button></div>';
  panel.querySelector('button').onclick = goHomeNow;
  area.hidden = true;
  $('progressSettings').hidden = true;
  actions.style.display = 'none';
  $('usernameField').style.display = 'none';
  if (preview) {
    const back = document.createElement('button');
    back.className = 'btn btn-secondary';
    back.textContent = t.backToVote;
    back.onclick = () => {
      panel.remove();
      area.hidden = false;
      $('progressSettings').hidden = false;
      actions.style.display = '';
      if (item.requireUsername) $('usernameField').style.display = 'block';
      focusHeading(area.querySelector('.vote-item-header'));
    };
    panel.querySelector('.result-actions').append(back);
  }
  container.append(panel);
  // 解除提交中的 inert 状态之后再聚焦，避免读屏和键盘焦点被吞掉。
  queueMicrotask(() => { if (panel.isConnected) focusHeading(panel.querySelector('.result-header')); });
}

load();
