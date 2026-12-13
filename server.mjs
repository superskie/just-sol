// Local server: serves public/ and the same API handlers as the Cloudflare Pages Functions.
// Usage: node server.mjs  (reads COINGECKO_API_KEY from .env or ENV_FILE, port from PORT, default 8788)
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, normalize, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleAnalyze, handleHedgeAction, handleActionsJson } from './lib/handlers.mjs';

const root = fileURLToPath(new URL('.', import.meta.url)); // a plain path on every OS (Windows, spaces)
const env = { ...process.env };
const envFile = process.env.ENV_FILE || join(root, '.env');
if (existsSync(envFile)) for (const line of readFileSync(envFile, 'utf8').split('\n')) {
  const i = line.indexOf('=');
  if (i > 0 && !line.startsWith('#')) env[line.slice(0, i).trim()] ??= line.slice(i + 1).trim();
}
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.txt': 'text/plain' };
const pub = join(root, 'public');

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    let response;
    const body = ['POST', 'PUT'].includes(req.method) ? await new Promise((r, j) => { let b = ''; req.on('data', (c) => { b += c; if (b.length > 65536) { j(new Error('body too large')); req.destroy(); } }); req.on('end', () => r(b)); }) : undefined;
    const request = new Request(url, { method: req.method, headers: req.headers, body });
    if (url.pathname === '/api/analyze') response = await handleAnalyze(request, env);
    else if (url.pathname === '/api/actions/hedge') response = await handleHedgeAction(request, env);
    else if (url.pathname === '/actions.json') response = handleActionsJson();
    else {
      let p = normalize(join(pub, decodeURIComponent(url.pathname)));
      if (p !== pub && !p.startsWith(pub + sep)) { res.writeHead(403).end(); return; }
      if (existsSync(p) && statSync(p).isDirectory()) p = join(p, 'index.html');
      if (!existsSync(p) && existsSync(p + '.html')) p += '.html';
      if (!existsSync(p)) { res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found'); return; }
      res.writeHead(200, { 'content-type': types[extname(p)] || 'application/octet-stream' }).end(readFileSync(p));
      return;
    }
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (e) {
    console.error(e);
    if (!res.headersSent) res.writeHead(500).end('error');
  }
}).listen(Number(process.env.PORT || 8788), '127.0.0.1', () => console.log(`Just SOL? on http://127.0.0.1:${process.env.PORT || 8788}`));
