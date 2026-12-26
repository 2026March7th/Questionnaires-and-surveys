const crypto = require('node:crypto');
const { collectionState } = require('./collection');

class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function check(condition, message = '数据格式错误', code = 'INVALID_DATA') {
  if (!condition) throw new ApiError(400, code, message);
}

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id) && !(id in Object.prototype);
const validHash = value => typeof value === 'string' && /^(?:[a-f0-9]{64}|scrypt:[a-f0-9]{32}:[a-f0-9]{64})$/.test(value);

function label(value) {
  check(typeof value === 'string' && value.trim(), '请填写标题、题目和选项', 'EMPTY_LABEL');
  return value.trim();
}

function flag(value, fallback = false) {
  if (value === undefined) return fallback;
  check(typeof value === 'boolean');
  return value;
}

function limit(value = 0) {
  check(Number.isSafeInteger(value) && value >= 0, '次数必须是非负整数', 'INVALID_LIMIT');
  return value;
}

function timestamp(value) {
  if (value == null) return null;
  check(typeof value === 'string' && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString() === value, '时间格式不正确', 'INVALID_SCHEDULE');
  return value;
}

function collectionSettings(item) {
  const status = item.status === undefined ? 'open' : item.status;
  check(['open', 'closed', 'draft'].includes(status));
  const startsAt = timestamp(item.startsAt);
  const endsAt = timestamp(item.endsAt);
  check(!startsAt || !endsAt || Date.parse(startsAt) < Date.parse(endsAt),
    '结束时间必须晚于开始时间', 'INVALID_SCHEDULE');
  return { status, startsAt, endsAt, responseLimit: limit(item.responseLimit) };
}

function questionsFor(item) {
  const ids = new Set();
  check(Array.isArray(item.questions) && item.questions.length, '至少需要一道题目', 'NO_QUESTIONS');
  return item.questions.map(q => {
    check(record(q) && validId(q.id) && !ids.has(q.id));
    ids.add(q.id);
    const question = { id: q.id, type: q.type, text: label(q.text), required: flag(q.required, true) };
    if (item.type === 'survey' && q.type === 'text') return question;
    check(q.type === 'single' || q.type === 'multiple');
    check(Array.isArray(q.options) && q.options.length >= (item.type === 'vote' ? 2 : 1),
      '选项不足', 'MIN_OPTIONS');
    question.options = q.options.map(label);
    check(new Set(question.options).size === question.options.length, '选项不能重复', 'DUPLICATE_OPTIONS');
    if (item.type === 'vote' && q.type === 'multiple') {
      question.maxVotes = limit(q.maxVotes);
      check(question.maxVotes <= q.options.length, '最多可选票数超过候选人数', 'INVALID_LIMIT');
    }
    return question;
  });
}

function normalizeItems(items) {
  check(Array.isArray(items));
  const ids = new Set();
  const shortIds = new Set();
  return items.map(item => {
    check(record(item) && validId(item.id) && !ids.has(item.id));
    ids.add(item.id);
    let shortId = item.shortId;
    if (!shortId) {
      do { shortId = crypto.randomBytes(4).toString('hex'); } while (shortIds.has(shortId));
    }
    check(typeof shortId === 'string' && /^[a-z0-9]{8}$/i.test(shortId) && !shortIds.has(shortId.toLowerCase()));
    shortIds.add(shortId.toLowerCase());
    check(item.type === 'vote' || item.type === 'survey');
    check(item.description === undefined || typeof item.description === 'string');
    check(item.password == null || validHash(item.password));
    const requireUsername = flag(item.requireUsername);
    const preventDuplicateUsername = flag(item.preventDuplicateUsername);
    check(!preventDuplicateUsername || requireUsername);
    return {
      id: item.id, shortId, type: item.type, title: label(item.title), description: item.description || '',
      ...collectionSettings(item),
      ipLimit: limit(item.ipLimit), requireUsername, preventDuplicateUsername,
      password: item.password || null, questions: questionsFor(item),
      showResultsBefore: flag(item.showResultsBefore), showResultsAfter: flag(item.showResultsAfter, true)
    };
  });
}

// 答案以选项下标保存。已有结果时，改变其含义会让历史统计失真。
function preservesAnswers(old, item) {
  const byId = new Map(item.questions.map(q => [q.id, q]));
  return item.type === old.type && old.questions.every(prev => {
    const next = byId.get(prev.id);
    return next && prev.text.trim() === next.text && prev.type === next.type &&
      (prev.type === 'text' || prev.options.every((option, i) => next.options[i] === option));
  });
}

function readAnswers(item, raw, importing = false) {
  check(record(raw), '答案格式错误', 'INVALID_ANSWER');
  const ids = new Set(item.questions.map(q => q.id));
  check(Object.keys(raw).every(id => ids.has(id)), '题目已变更，请刷新页面', 'INVALID_ANSWER');
  const answers = Object.create(null);
  let answered = false;
  for (const q of item.questions) {
    const input = raw[q.id];
    const required = !importing && q.required !== false;
    if (input === undefined) {
      check(!required, '请完成必答题', 'REQUIRED');
      continue;
    }
    if (q.type === 'text') {
      check(typeof input === 'string' && input.length <= 100000, '填空格式错误', 'INVALID_ANSWER');
      check(!required || input.trim(), '请完成必答题', 'REQUIRED');
      answers[q.id] = input;
      continue;
    }
    const value = record(input) ? input.value : input;
    const choices = q.type === 'single' ? [value] : value;
    check(Array.isArray(choices) && choices.every(i => Number.isInteger(i) && i >= 0 && i < q.options.length)
      && new Set(choices).size === choices.length, '选项无效或重复', 'INVALID_ANSWER');
    check(!required || choices.length, '请完成必答题', 'REQUIRED');
    if (!importing && item.type === 'vote' && q.type === 'multiple' && q.maxVotes > 0) {
      check(choices.length <= q.maxVotes, '超过最大票数', 'MAX_VOTES');
    }
    if (choices.length) answered = true;
    if (record(input)) {
      check(typeof input.other === 'string' && input.other.length <= 100000 &&
        choices.some(i => /^(?:其他|其它|other)[:：]?$/i.test(q.options[i].trim())), '其他选项无效', 'INVALID_ANSWER');
      answers[q.id] = { value, other: input.other };
    } else {
      answers[q.id] = value;
    }
  }
  check(importing || item.type !== 'vote' || answered, '请至少选择一个选项', 'REQUIRED');
  return answers;
}

function importResults(item, results = []) {
  check(Array.isArray(results));
  const ids = new Set();
  return results.map(row => {
    check(record(row) && validId(row.id) && !ids.has(row.id) &&
      typeof row.time === 'string' && Number.isFinite(Date.parse(row.time)));
    ids.add(row.id);
    const saved = { id: row.id, time: row.time, answers: readAnswers(item, row.answers, true) };
    for (const key of ['username', 'fingerprint', 'ipHash', 'requestId']) {
      if (row[key] !== undefined) {
        check(typeof row[key] === 'string');
        saved[key] = row[key];
      }
    }
    return saved;
  });
}

function submit(item, input, ipHash) {
  check(record(input));
  const index = item.responseIndex;
  const row = { id: crypto.randomUUID(), time: new Date().toISOString(), ipHash };
  if (item.requireUsername || item.preventDuplicateUsername) {
    check(typeof input.username === 'string' && input.username.trim() && input.username.trim().length <= 128,
      '请填写用户名', 'USERNAME_REQUIRED');
    row.username = input.username.trim();
  }
  row.answers = readAnswers(item, input.answers);
  // 请求可能在服务端写入成功后断线。重试同一份表单时不能再记一票。
  if (input.requestId !== undefined) {
    check(typeof input.requestId === 'string' && /^[a-f0-9]{32}$/.test(input.requestId));
    row.requestId = input.requestId;
    const previous = index ? index.byRequest(row.requestId) : item.results?.find(r => r.requestId === row.requestId);
    if (previous) {
      if (previous.ipHash === ipHash && previous.username === row.username &&
        JSON.stringify(previous.answers) === JSON.stringify(row.answers)) return false;
      throw new ApiError(409, 'ALREADY_SUBMITTED', '这份表单已提交，请勿重复提交');
    }
  }
  const state = collectionState(item);
  if (state !== 'open') throw new ApiError(409, state.toUpperCase(), '当前项目未开放收集');
  if (item.ipLimit > 0 && (index ? index.ipCount(ipHash) :
    (item.results || []).filter(r => r.ipHash === ipHash).length) >= item.ipLimit) {
    throw new ApiError(429, 'IP_LIMIT', '已达到提交次数上限');
  }
  if (item.preventDuplicateUsername && (index ? index.hasUser(row.username.toLowerCase()) :
    item.results?.some(r => typeof r.username === 'string' && r.username.trim().toLowerCase() === row.username.toLowerCase()))) {
    throw new ApiError(409, 'DUPLICATE_USERNAME', '该用户名已经提交过');
  }
  return row;
}

function summary(item) {
  const { id, shortId, type, title, description } = item;
  const state = collectionState(item);
  return { id, shortId, type, title, description, questionCount: item.questions.length,
    hasPassword: !!item.password, state, ...(state === 'scheduled' ? { serverTime: Date.now() } : {}),
    startsAt: item.startsAt || null, endsAt: item.endsAt || null };
}

function statistics(item) {
  const results = item.responseIndex?.rows() ?? item.results ?? [];
  const counts = Object.create(null);
  for (const q of item.questions) counts[q.id] = q.options.map(() => 0);
  let total = 0;
  for (const row of results) {
    total++;
    for (const q of item.questions) {
      const totals = counts[q.id];
      const input = row.answers?.[q.id];
      const value = record(input) ? input.value : input;
      for (const i of new Set(Array.isArray(value) ? value : [value])) {
        if (Number.isInteger(i) && i >= 0 && i < totals.length) totals[i]++;
      }
    }
  }
  return { total, counts };
}

function publicItem(item) {
  const view = summary(item);
  if (view.state !== 'open') return view;
  const { requireUsername, preventDuplicateUsername, showResultsBefore, showResultsAfter } = item;
  view.questions = item.questions.map(({ id, type, text, required, options, maxVotes }) =>
    ({ id, type, text, required, options, maxVotes }));
  view.requireUsername = !!(requireUsername || preventDuplicateUsername);
  view.version = item.version || 0;
  if (item.type === 'vote') {
    view.showResultsBefore = !!showResultsBefore;
    view.showResultsAfter = showResultsAfter !== false;
    if (showResultsBefore) view.stats = statistics(item);
  }
  return view;
}

module.exports = { ApiError, check, record, validHash, normalizeItems, preservesAnswers,
  importResults, submit, summary, statistics, publicItem };
