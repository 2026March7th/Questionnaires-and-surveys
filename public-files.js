// 只打包和对外提供清单中的文件，存储、服务端代码与依赖均留在服务端。
const staticFiles = {
  '/': 'index.html',
  '/admin': 'admin/index.html',
  '/admin/': 'admin/index.html',
  '/admin/index.html': 'admin/index.html'
};
for (const file of ['index.html', 'select.html', 'vote.html', 'survey.html', '404.html',
  'ui.css', 'form.css', 'client.js', 'participant.js', 'collection.js', 'report.js', 'favicon.svg', 'robots.txt']) {
  staticFiles['/' + file] = file;
}
module.exports = { staticFiles };
