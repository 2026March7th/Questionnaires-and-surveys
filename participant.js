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
const requestId = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
let item, accessToken, busy = false, currentQ = 0;

const messages = {
  'zh-CN': {
    optional: '选填', unselect: '再次点击可取消选择', missing: '请完成第 {0} 题',
    loading: '加载中…', network: '请求失败，请重试', input: '请输入', votes: '票',
    duplicate: '该用户名已经提交过', limit: '最多可选 {0} 项', invalid: '请检查答案',
    stale: '项目已更新或授权已过期，请刷新页面', rate: '尝试次数过多，请稍后再试'
  },
  'zh-TW': {
    optional: '選填', unselect: '再次點選可取消選擇', missing: '請完成第 {0} 題',
    loading: '載入中…', network: '請求失敗，請重試', input: '請輸入', votes: '票',
    duplicate: '該用戶名已經提交過', limit: '最多可選 {0} 項', invalid: '請檢查答案',
    stale: '項目已更新或授權已過期，請重新整理', rate: '嘗試次數過多，請稍後再試'
  },
  en: {
    optional: 'Optional', unselect: 'Select again to clear', missing: 'Please answer question {0}.',
    loading: 'Loading…', network: 'Request failed. Please try again.', input: 'Your answer', votes: 'votes',
    duplicate: 'This username has already submitted a response.', limit: 'Select up to {0}', invalid: 'Check your answers.',
    stale: 'The form changed or access expired. Please refresh.', rate: 'Too many attempts. Please try again later.'
  }
}[lang];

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

function displayError(message, element = $('error')) {
  element.textContent = message;
  element.classList.toggle('show', !!message);
}

function setBusy(value) {
  busy = value;
  container.inert = value;
  container.setAttribute('aria-busy', String(value));
  $('pwdGateBtn').disabled = value;
  $(isVote ? 'btnSubmit' : 'btnNext').disabled = value;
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
    deadline.style.marginTop = '8px';
    $(kind + 'Desc').append(deadline);
  }
  if (item.requireUsername) {
    $('usernameField').style.display = 'block';
    $('usernameInput').placeholder = t.usernamePlaceholder;
    $('usernameField').querySelector('label').textContent = t.usernameLabel;
  }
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

function isOther(label) {
  return /^(?:其他|其它|other)[:：]?$/i.test(label.trim());
}

function renderQuestion(q, index) {
  const box = document.createElement('div');
  box.className = isVote ? 'vote-item' : 'question';
  const title = escHtml(q.text) + (q.required === false ? '' :
    '<span class="' + box.className + '-required">*</span>');
  box.innerHTML = isVote ?
    '<div class="vote-item-header"><div class="vote-item-num">' + (index + 1) +
      '</div><div class="vote-item-text">' + title + '</div></div>' :
    '<div class="question-num">' + $('pageIndicator').textContent + '</div><div class="question-text">' + title + '</div>';
  const hints = [];
  if (q.required === false) hints.push(messages.optional);
  if (q.type === 'single' && q.required === false) hints.push(messages.unselect);
  if (q.type === 'multiple' && q.maxVotes > 0) hints.push(messages.limit.replace('{0}', q.maxVotes));
  if (hints.length) {
    const hint = document.createElement('div');
    hint.className = 'question-hint';
    hint.textContent = hints.join(' · ');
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
  const selected = i => multiple ? !!answers[q.id]?.includes(i) : answers[q.id] === i;

  function update() {
    let showOther = false;
    Array.from(choices.children).forEach((button, i) => {
      button.classList.toggle('selected', selected(i));
      button.setAttribute('aria-pressed', String(selected(i)));
      if (selected(i) && isOther(q.options[i])) showOther = true;
    });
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
      if (multiple) {
        const list = answers[q.id] ||= [];
        if (selected(i)) list.splice(list.indexOf(i), 1);
        else if (isVote && q.maxVotes > 0 && list.length >= q.maxVotes) {
          return displayError(messages.limit.replace('{0}', q.maxVotes));
        } else list.push(i);
      } else if (q.required === false && selected(i)) {
        delete answers[q.id];
      } else {
        answers[q.id] = i;
      }
      update();
      if (selected(i) && isOther(option)) input.focus();
    };
    choices.append(button);
  });
  update();
  box.append(choices, input);
  return box;
}

function renderStep() {
  const total = item.questions.length;
  $('progressFill').style.width = (currentQ + 1) / total * 100 + '%';
  $('pageIndicator').textContent = t.page.replace('{0}', currentQ + 1).replace('{1}', total);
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
  if (q.required !== false && !answered(q)) return displayError(t.errorRequired);
  if (currentQ === item.questions.length - 1) return submitAnswers();
  currentQ++;
  renderStep();
}

function prevQuestion() {
  if (busy || !currentQ) return;
  currentQ--;
  renderStep();
}

function submitVote() {
  const missing = item.questions.findIndex(q => q.required !== false && !answered(q));
  if (missing !== -1) {
    const first = area.children[missing].querySelector('button');
    first.focus();
    first.scrollIntoView({ block: 'center' });
    return displayError(messages.missing.replace('{0}', missing + 1));
  }
  if (!item.questions.some(answered)) return displayError(t.errorRequired);
  return submitAnswers();
}

async function submitAnswers() {
  if (busy) return;
  const username = $('usernameInput').value.trim();
  if (item.requireUsername && !username) {
    $('usernameInput').focus();
    return displayError(t.usernameRequired);
  }
  displayError('');
  const result = { answers: Object.create(null), username, requestId };
  for (const [id, value] of Object.entries(answers)) {
    result.answers[id] = otherTexts[id] ? { value, other: otherTexts[id] } : value;
  }
  setBusy(true);
  try {
    const saved = await api('submit/' + encodeURIComponent(itemId), { result, version: item.version }, headers());
    if (!saved.success) throw new Error();
    if (isVote && saved.stats) renderResults(saved.stats, false);
    else notice(t.thanks, true);
  } catch (error) {
    displayError(errorText(error));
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
  let html = '<div class="result-header">' + t.resultTitle + '</div>';
  for (const q of item.questions) {
    html += '<div class="result-item"><div class="result-item-title">' + escHtml(q.text) + '</div>';
    q.options.forEach((option, i) => {
      const count = stats.counts[q.id][i];
      const pct = stats.total ? Math.round(count / stats.total * 100) : 0;
      const unit = lang === 'en' && count === 1 ? 'vote' : messages.votes;
      html += '<div class="bar-wrap"><div class="bar-label" title="' + escHtml(option) + '">' + escHtml(option) +
        '</div><div class="bar-bg"><div class="bar-fill bar-' + i % 10 + '" style="width:' + pct + '%">' +
        (pct >= 15 ? '<span class="bar-fill-text">' + pct + '%</span>' : '') +
        '</div></div><div class="bar-count">' + count + ' ' + unit + '</div></div>';
    });
    html += '</div>';
  }
  const total = lang === 'en' && stats.total === 1 ? '1 person voted' : t.total.replace('{0}', stats.total);
  panel.innerHTML = html + '<div class="result-total">' + total + '</div><div class="result-actions">' +
    '<button class="btn btn-primary">' + t.backHome + '</button></div>';
  panel.querySelector('button').onclick = goHomeNow;
  area.hidden = true;
  actions.style.display = 'none';
  $('usernameField').style.display = 'none';
  if (preview) {
    const back = document.createElement('button');
    back.className = 'btn btn-secondary';
    back.textContent = t.backToVote;
    back.onclick = () => {
      panel.remove();
      area.hidden = false;
      actions.style.display = '';
      if (item.requireUsername) $('usernameField').style.display = 'block';
    };
    panel.querySelector('.result-actions').append(back);
  }
  container.append(panel);
}

load();
