const { put, list, del } = require('@vercel/blob');
const COLS = ['orders', 'groups', 'group_items', 'popular', 'menu_items', 'menu_options'];
const dir = c => 'kd/' + c + '/';

// Каждая запись — новый файл с уникальным именем (кэш CDN не мешает), читаем самый новый.
async function newest(col) {
  const { blobs } = await list({ prefix: dir(col), limit: 1000 });
  blobs.sort((x, y) => (x.pathname < y.pathname ? 1 : -1));
  return blobs;
}
async function read(col) {
  const blobs = await newest(col);
  if (!blobs.length) return {};
  const r = await fetch(blobs[0].url, { cache: 'no-store' });
  if (!r.ok) return {};
  try { return await r.json(); } catch (e) { return {}; }
}
async function write(col, docs) {
  const old = await newest(col);
  const name = dir(col) + String(Date.now()).padStart(15, '0') + '-' + Math.random().toString(36).slice(2, 7) + '.json';
  await put(name, JSON.stringify(docs), { access: 'public', addRandomSuffix: false, contentType: 'application/json' });
  const stale = old.slice(0, 50).map(x => x.url);
  if (stale.length) { try { await del(stale); } catch (e) {} }
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method === 'GET' && req.query.selftest === '1') {
      const docs = await read('popular');
      docs.__selftest = { t: Date.now() };
      await write('popular', docs);
      const back = await read('popular');
      const seen = !!back.__selftest;
      delete back.__selftest;
      await write('popular', back);
      return res.status(200).json({ wrote: true, readBack: seen, left: Object.keys(back) });
    }
    if (req.method === 'GET') {
      const col = String(req.query.col || '');
      if (!COLS.includes(col)) return res.status(400).json({ error: 'bad collection' });
      return res.status(200).json({ docs: await read(col) });
    }
    if (req.method === 'POST') {
      const b = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
      const { op, col, id, data } = b;
      if (!COLS.includes(col) || !id || typeof id !== 'string' || id.length > 80) return res.status(400).json({ error: 'bad request' });
      if (!['set', 'update'].includes(op) || typeof data !== 'object' || data === null) return res.status(400).json({ error: 'bad request' });
      if (JSON.stringify(data).length > 20000) return res.status(413).json({ error: 'too large' });
      const docs = await read(col);
      if (Object.keys(docs).length > 3000 && !docs[id]) return res.status(507).json({ error: 'full' });
      docs[id] = op === 'set' ? data : Object.assign({}, docs[id], data);
      await write(col, docs);
      return res.status(200).json({ ok: true });
    }
    return res.status(405).json({ error: 'method' });
  } catch (e) {
    return res.status(503).json({ error: 'db unavailable' });
  }
};
