'use strict';

const $ = id => document.getElementById(id);
const urlParams = new URLSearchParams(location.search);
const lang = ['zh-CN', 'zh-TW', 'en'].includes(urlParams.get('lang')) ? urlParams.get('lang') : 'zh-CN';
document.documentElement.lang = lang;

const collectionLabels = {
  'zh-CN': {
    draft: '草稿', open: '收集中', scheduled: '尚未开始', ended: '已截止', full: '名额已满',
    closed: '已暂停', starts: '开始', ends: '截止', locked: '需要密码', all: '全部',
    status: '收集状态', capacity: '总份数上限（0 为不限）', schedule: '起止时间可留空，按本地时间显示',
    invalidSchedule: '截止时间必须晚于开始时间', share: '复制链接', duplicate: '复制为草稿',
    copyTitle: '副本', copiedLink: '参与链接已复制', backToList: '返回项目列表'
  },
  'zh-TW': {
    draft: '草稿', open: '收集中', scheduled: '尚未開始', ended: '已截止', full: '名額已滿',
    closed: '已暫停', starts: '開始', ends: '截止', locked: '需要密碼', all: '全部',
    status: '收集狀態', capacity: '總份數上限（0 為不限）', schedule: '起止時間可留空，按當地時間顯示',
    invalidSchedule: '截止時間必須晚於開始時間', share: '複製連結', duplicate: '複製為草稿',
    copyTitle: '副本', copiedLink: '參與連結已複製', backToList: '返回項目列表'
  },
  en: {
    draft: 'Draft', open: 'Open', scheduled: 'Not started', ended: 'Ended', full: 'Full',
    closed: 'Paused', starts: 'Starts', ends: 'Ends', locked: 'Password required', all: 'All',
    status: 'Collection status', capacity: 'Response limit (0 for unlimited)', schedule: 'Optional dates in your local time',
    invalidSchedule: 'End time must be later than start time.', share: 'Copy link', duplicate: 'Duplicate as draft',
    copyTitle: 'Copy', copiedLink: 'Participation link copied', backToList: 'Back to list'
  }
};

function stateLabel(item, locale = lang) {
  const labels = collectionLabels[locale];
  const time = item.state === 'scheduled' ? item.startsAt : item.state === 'open' ? item.endsAt : null;
  if (!time) return labels[item.state] || '';
  const when = new Date(time).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
  return labels[item.state] + ' · ' + (item.state === 'scheduled' ? labels.starts : labels.ends) + ' ' + when;
}

function participationLink(item, locale) {
  const url = new URL(item.type === 'survey' ? '/survey.html' : '/vote.html', location.origin);
  url.search = new URLSearchParams({ id: item.id, lang: locale });
  return url.href;
}

function escHtml(text) {
  return String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

async function api(path, body, headers = {}) {
  const response = await fetch('/api/' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    cache: 'no-store'
  });
  const data = await response.json();
  if (!response.ok || data.error || data.success === false) {
    throw Object.assign(new Error(data.error || 'Request failed'), {
      status: response.status, code: data.code, needSetup: data.needSetup
    });
  }
  return data;
}
