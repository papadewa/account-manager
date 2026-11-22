const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 5302;
const ROOT = __dirname;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const server = http.createServer((req, res) => {
  let url = new URL(req.url, 'http://localhost');
  let file = path.join(ROOT, url.pathname === '/' ? '/index-v4.html' : url.pathname);
  if (!file.startsWith(ROOT)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  fs.stat(file, (err, stat) => {
    if (err) {
      res.writeHead(404);
      return res.end('Not found: ' + url.pathname);
    }
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    fs.createReadStream(file).pipe(res);
  });
});

server.listen(PORT, () => {
  console.log('Serving ' + ROOT + ' on http://127.0.0.1:' + PORT);
  console.log('  index-v4.html — kependekan terisi');
  console.log('  index-v4-kosong.html — kependekan kosong');
});
