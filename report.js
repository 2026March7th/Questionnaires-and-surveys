'use strict';

// 展示、搜索、CSV 均基于同一份答案文本。展示层负责 HTML 转义。
function answerText(q, input) {
  if (input == null) return '';
  if (q.type === 'text') return String(input);
  if (typeof input === 'number') return q.options[input] || '';
  const value = input?.value ?? input;
  const choices = Array.isArray(value) ? value : [value];
  const labels = choices.map(i => q.options[i]).filter(Boolean);
  return labels.join(', ') + (input?.other ? ' (' + input.other + ')' : '');
}

function filterResponses(item, query) {
  const needle = query.trim().toLowerCase();
  if (!needle) return item.results;
  const matches = text => text?.toLowerCase().includes(needle);
  // 仅在本轮搜索内复用相同单选项的匹配结果。带补充文字的答案仍按完整显示文本搜索。
  const hits = item.questions.map(q => q.type === 'single' && q.options.length < item.results.length
    ? q.options.map(matches) : null);
  return item.results.filter(row => matches(row.id) || matches(row.username) ||
    item.questions.some((q, i) => {
      const input = row.answers[q.id];
      return hits[i] && typeof input === 'number' ? hits[i][input] : matches(answerText(q, input));
    }));
}

function questionReport(q, rows) {
  const counts = (q.options || []).map(() => 0);
  let answered = 0;
  for (const row of rows) {
    const input = row.answers[q.id];
    if (input == null) continue;
    if (q.type === 'text') {
      if (input.trim()) answered++;
      continue;
    }
    if (typeof input === 'number') {
      answered++;
      counts[input]++;
      continue;
    }
    const value = input?.value ?? input;
    const indices = Array.isArray(value) ? value : [value];
    if (indices.length) answered++;
    for (const index of indices) counts[index]++;
  }
  return { answered, skipped: rows.length - answered, counts };
}

function csvCell(value) {
  let text = String(value ?? '');
  // 电子表格会将某些以运算符、制表符或换行开头的单元格解释为公式。
  if (/^[\s\u0000-\u001f]*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}

function responseCSV(item, rows, headings) {
  const lines = [[...headings, ...item.questions.map(q => q.text)]];
  for (const row of rows) {
    lines.push([row.id, new Date(row.time).toISOString(), row.username,
      ...item.questions.map(q => answerText(q, row.answers[q.id]))]);
  }
  return '\ufeff' + lines.map(line => line.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

if (typeof module !== 'undefined') module.exports = { answerText, filterResponses, questionReport, responseCSV };
