import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

const answerDigest = '562e5c947c0e5d3ea6baf49eebcc873251fb3e8a3270edf16526b6bbc67a62d7';
const maxAnswerBytes = 256;
const index = readFileSync(new URL('./static/index.html', import.meta.url));
const envelope = readFileSync(new URL('./static/envelope.jpg', import.meta.url));
const resources = new Map([
  ['/', ['text/html; charset=utf-8', index]],
  ['/index.html', ['text/html; charset=utf-8', index]],
  ['/envelope.jpg', ['image/jpeg', envelope]],
  ['/healthz', ['text/plain', Buffer.from('ok\n')]],
]);

function checkAnswer(req, res) {
  const hash = createHash('sha256');
  let size = 0;
  req.on('data', chunk => {
    if (res.writableEnded) return;
    size += chunk.length;
    if (size > maxAnswerBytes) {
      res.writeHead(413, { Connection: 'close' }).end();
      return;
    }
    hash.update(chunk);
  });
  req.on('end', () => {
    if (res.writableEnded) return;
    const correct = hash.digest('hex') === answerDigest;
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ correct }));
  });
  req.on('error', () => res.destroy());
}

createServer((req, res) => {
  const path = req.url.split('?')[0];
  if (path === '/check') {
    if (req.method === 'POST') checkAnswer(req, res);
    else res.writeHead(405, { Allow: 'POST' }).end();
    return;
  }
  const resource = resources.get(path);
  if (!resource) {
    res.writeHead(404).end();
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  const [contentType, body] = resource;
  res.writeHead(200, { 'Content-Type': contentType, 'Content-Length': body.length });
  res.end(req.method === 'HEAD' ? undefined : body);
}).listen(Number(process.env.PORT || 8009), '0.0.0.0');
