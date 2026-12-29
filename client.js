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
    invalidDate: '请填写有效的本地日期和时间', invalidSchedule: '截止时间必须晚于开始时间', share: '复制链接', duplicate: '复制为草稿',
    copyTitle: '副本', copiedLink: '参与链接已复制', backToList: '返回项目列表'
  },
  'zh-TW': {
    draft: '草稿', open: '收集中', scheduled: '尚未開始', ended: '已截止', full: '名額已滿',
    closed: '已暫停', starts: '開始', ends: '截止', locked: '需要密碼', all: '全部',
    status: '收集狀態', capacity: '總份數上限（0 為不限）', schedule: '起止時間可留空，按當地時間顯示',
    invalidDate: '請填寫有效的當地日期和時間', invalidSchedule: '截止時間必須晚於開始時間', share: '複製連結', duplicate: '複製為草稿',
    copyTitle: '副本', copiedLink: '參與連結已複製', backToList: '返回項目列表'
  },
  en: {
    draft: 'Draft', open: 'Open', scheduled: 'Not started', ended: 'Ended', full: 'Full',
    closed: 'Paused', starts: 'Starts', ends: 'Ends', locked: 'Password required', all: 'All',
    status: 'Collection status', capacity: 'Response limit (0 for unlimited)', schedule: 'Optional dates in your local time',
    invalidDate: 'Enter a valid local date and time.', invalidSchedule: 'End time must be later than start time.', share: 'Copy link', duplicate: 'Duplicate as draft',
    copyTitle: 'Copy', copiedLink: 'Participation link copied', backToList: 'Back to list'
  }
};

const dateFormats = new Map();
function stateLabel(item, locale = lang) {
  const labels = collectionLabels[locale];
  const time = item.state === 'scheduled' ? item.startsAt : item.state === 'open' ? item.endsAt : null;
  if (!time) return labels[item.state] || '';
  if (!dateFormats.has(locale)) {
    dateFormats.set(locale, new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }));
  }
  const when = dateFormats.get(locale).format(new Date(time));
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

// 搜索覆盖全部项目。只为当前页创建节点，刷新时保留页码，必要时回退到最后一页。
function projectPager(list, pager, render) {
  const size = 20;
  let page = 0;
  return {
    reset() { page = 0; },
    slice(items, revealId) {
      if (revealId) {
        const index = items.findIndex(item => item.id === revealId);
        if (index >= 0) page = Math.floor(index / size);
      }
      const pages = Math.ceil(items.length / size);
      page = Math.max(0, Math.min(page, pages - 1));
      pager.replaceChildren();
      pager.hidden = pages <= 1;
      if (pages > 1) {
        const [prev, next] = {
          'zh-CN': ['上一页', '下一页'], 'zh-TW': ['上一頁', '下一頁'], en: ['Previous', 'Next']
        }[document.documentElement.lang];
        function button(label, delta) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.textContent = label;
          btn.disabled = page + delta < 0 || page + delta >= pages;
          btn.onclick = () => {
            page += delta;
            render();
            list.focus({ preventScroll: true });
            list.scrollIntoView({ block: 'start' });
          };
          return btn;
        }
        pager.append(button(prev, -1), (page + 1) + ' / ' + pages, button(next, 1));
      }
      return items.slice(page * size, (page + 1) * size);
    }
  };
}

// 参与页与管理预览使用相同的选项提示。
function isOther(label) {
  return /^(?:其他|其它|other)[:：]?$/i.test(label.trim());
}

const choiceMessages = {
  'zh-CN': { optional: '选填', unselect: '再次点击可取消选择', limit: '最多可选 {0} 项', full: '最多可选 {0} 项，请先取消一项。', other: '请填写其他内容' },
  'zh-TW': { optional: '選填', unselect: '再次點選可取消選擇', limit: '最多可選 {0} 項', full: '最多可選 {0} 項，請先取消一項。', other: '請填寫其他內容' },
  en: { optional: 'Optional', unselect: 'Select again to clear', limit: 'Select up to {0}', full: 'Limit reached. Clear a selection to choose another.', other: 'Please specify' }
};

function choiceHint(question, locale) {
  const text = choiceMessages[locale];
  const hints = [];
  if (question.required === false) hints.push(text.optional);
  if (question.type === 'single' && question.required === false) hints.push(text.unselect);
  if (question.type === 'multiple' && question.maxVotes > 0) hints.push(text.limit.replace('{0}', question.maxVotes));
  return hints.join(' · ');
}
