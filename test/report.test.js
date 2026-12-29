const { test } = require('node:test');
const assert = require('node:assert/strict');
const { answerText, filterResponses, questionReport, responseCSV } = require('../report');

const questions = [
  { id: 's', type: 'single', text: '单选', options: ['正确', '其他'] },
  { id: 'm', type: 'multiple', text: '多选', options: ['甲','乙'] },
  { id: 'a', type: 'text', text: '=文本' }
];
const results = [
  { id: '1', username: ' +风险', time: '2026-05-01T00:00:00Z', ipHash: 'secret',
    answers: { s: 0, m: [0,1], a: '文"字,\n下一行' } },
  { id: '2', username: 'Tom', time: '2026-05-02T00:00:00Z',
    answers: { s: { value: 1, other: 'First' }, m: [], a: '@SUM(1)' } },
  { id: '3', time: '2026-05-03T00:00:00Z', answers: { a: ' ' } }
];
const item = { questions, results };

test('逐题统计保留第 0 个选项，跳过空白和空数组，多选按人数计', () => {
  assert.deepEqual(questionReport(questions[0], results), { answered: 2, skipped: 1, counts: [1,1] });
  assert.deepEqual(questionReport(questions[1], results), { answered: 1, skipped: 2, counts: [1,1] });
  assert.deepEqual(questionReport(questions[2], results), { answered: 2, skipped: 1, counts: [] });
  assert.equal(answerText(questions[0], results[1].answers.s), '其他 (First)');
});

test('搜索按编号、姓名、选项文字和其他内容匹配，排除内部标识', () => {
  for (const query of ['2', ' TOM ', '其他', 'first']) assert.deepEqual(filterResponses(item, query), [results[1]]);
  assert.deepEqual(filterResponses(item, '甲'), [results[0]]);
  assert.deepEqual(filterResponses(item, 'secret'), []);
  assert.equal(filterResponses(item, '  ').length, 3);
});

test('单选快速匹配与逐答卷显示文本一致，按本轮关键词和当前选项重新计算', () => {
  const many = {
    questions: [...questions, { id: 'b', type: 'single', options: ['A', 'B', 'C'] }],
    results: Array.from({ length: 120 }, (_, i) => ({
      ...results[i % 3], id: 'r' + i, answers: { ...results[i % 3].answers, b: Math.floor(i / 3) % 3 }
    }))
  };
  for (const query of [' 正确 ', 'a', 'B', '甲, 乙', '其他 (fir', '下一行', '@sum', 'TOM', 'r12', 'secret', '无匹配']) {
    const expected = many.results.filter(row => [row.id, row.username,
      ...many.questions.map(q => answerText(q, row.answers[q.id]))]
      .some(value => value?.toLowerCase().includes(query.trim().toLowerCase())));
    assert.deepEqual(filterResponses(many, query), expected);
  }
  many.questions.at(-1).options[0] = '改名';
  assert.equal(filterResponses(many, '改名').length, 42);
});

test('CSV 只导出筛选结果，保留中文引号与换行，避免公式求值', () => {
  const csv = responseCSV(item, results.slice(0,2), ['ID','UTC','用户名']);
  assert.equal(csv, '\ufeff"ID","UTC","用户名","单选","多选","\'=文本"\r\n' +
    '"1","2026-05-01T00:00:00.000Z","\' +风险","正确","甲, 乙","文""字,\n下一行"\r\n' +
    '"2","2026-05-02T00:00:00.000Z","Tom","其他 (First)","","\'@SUM(1)"\r\n');
});
