// Frame capture sink for Tidebreaker. Run: node tools/capture/server.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, 'out');
const PORT = Number(process.env.CAPTURE_PORT || 5200);
const counts = {};

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST,GET,OPTIONS',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Max-Age': '86400',
};

function send(res, code, body, type = 'text/plain') {
  res.writeHead(code, { ...CORS, 'Content-Type': type });
  res.end(body);
}
const safeSeg = (s) => (s && /^[A-Za-z0-9_-]+$/.test(s) ? s : null);


const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }

    if (req.method === 'GET' && url.pathname === '/status') {
      return send(res, 200, JSON.stringify({ segments: counts }), 'application/json');
    }

    if (req.method === 'POST' && url.pathname === '/frame') {
      const seg = safeSeg(url.searchParams.get('seg'));
      const i = parseInt(url.searchParams.get('i'), 10);
      if (!seg || !Number.isInteger(i) || i < 0) return send(res, 400, 'bad seg/i');
      const dir = path.join(OUT, seg, 'frames');
      await fs.promises.mkdir(dir, { recursive: true });
      const name = String(i).padStart(6, '0');
      const tmp = path.join(dir, name + '.part');
      // Sniff magic bytes from first chunk, then stream the rest to disk.
      let ext = null;
      const ws = fs.createWriteStream(tmp);
      async function* sniff(src) {
        for await (const chunk of src) {
          if (ext === null) {
            if (chunk[0] === 0x89 && chunk[1] === 0x50) ext = 'png';
            else ext = 'jpg';
          }
          yield chunk;
        }
      }
      await pipeline(req, sniff, ws);
      if (ext === null) { await fs.promises.unlink(tmp).catch(() => {}); return send(res, 400, 'empty body'); }
      // remove a stale file of the other extension, then rename
      const other = path.join(dir, name + (ext === 'png' ? '.jpg' : '.png'));
      await fs.promises.unlink(other).catch(() => {});
      await fs.promises.rename(tmp, path.join(dir, name + '.' + ext));
      counts[seg] = (counts[seg] || 0) + 1;
      if (counts[seg] % 60 === 0) console.log(`[${seg}] ${counts[seg]} frames (last i=${i})`);
      return send(res, 200, 'ok');
    }

    if (req.method === 'POST' && url.pathname === '/telemetry') {
      const seg = safeSeg(url.searchParams.get('seg'));
      if (!seg) return send(res, 400, 'bad seg');
      const dir = path.join(OUT, seg);
      await fs.promises.mkdir(dir, { recursive: true });
      await pipeline(req, fs.createWriteStream(path.join(dir, 'telemetry.json')));
      console.log(`[${seg}] telemetry saved`);
      return send(res, 200, 'ok');
    }

    send(res, 404, 'not found');
  } catch (e) {
    console.error('request error', e);
    if (!res.headersSent) send(res, 500, String(e)); else res.destroy();
  }
});
server.requestTimeout = 0;
server.headersTimeout = 60000;
server.listen(PORT, '127.0.0.1', () => console.log(`capture server on http://127.0.0.1:${PORT}  out=${OUT}`));
