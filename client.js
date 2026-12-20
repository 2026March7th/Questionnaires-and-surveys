'use strict';

const $ = id => document.getElementById(id);
const urlParams = new URLSearchParams(location.search);
const lang = ['zh-CN', 'zh-TW', 'en'].includes(urlParams.get('lang')) ? urlParams.get('lang') : 'zh-CN';
document.documentElement.lang = lang;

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
