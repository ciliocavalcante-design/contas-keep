const allowedOrigin = 'https://ciliocavalcante-design.github.io';

const appOrigin = 'https://contas-keep-api.ciliocavalcante.workers.dev';
const appAssets = 'https://raw.githubusercontent.com/ciliocavalcante-design/contas-keep/8f76570967201d135cbe72b45ecd76294ac3270d/';
const assets = { '/': 'index.html', '/app.js': 'app.js', '/style.css': 'style.css' };

export default {
  async fetch(request, env, ctx) {
    const path = new URL(request.url).pathname;
    const origin = request.headers.get('Origin');
    if (path === '/session/snapshot' || Object.hasOwn(assets, path)) {
      const identity = await ctx.access?.getIdentity();
      if (identity?.email?.toLowerCase() !== env.ACCESS_OWNER_EMAIL?.toLowerCase() || !identity?.email) {
        return new Response('Acesso restrito', { status: 403, headers: { 'Cache-Control': 'no-store' } });
      }
      if (path === '/session/snapshot') {
        if ((origin && origin !== appOrigin) || (request.method === 'PUT' && origin !== appOrigin)) {
          return new Response(null, { status: 403 });
        }
        return withHeaders(await sync(request, env), { 'Cache-Control': 'no-store' });
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return new Response(null, { status: 405 });
      }
      const asset = await fetch(appAssets + assets[path], { method: request.method });
      if (!asset.ok) return new Response('Site temporariamente indisponível', { status: 502 });
      const types = { '/': 'text/html', '/app.js': 'text/javascript', '/style.css': 'text/css' };
      return new Response(asset.body, { headers: {
        'Content-Type': types[path] + '; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
      } });
    }
    const headers = {
      'Cache-Control': 'no-store',
      'Vary': 'Origin',
      'Access-Control-Allow-Origin': allowedOrigin,
      'Access-Control-Allow-Methods': 'GET, PUT, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type'
    };
    if (path !== '/v2' && path !== '/devices/activate') return new Response(null, { status: 404, headers });
    if (origin && origin !== allowedOrigin) return new Response(null, { status: 403, headers });
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (path === '/devices/activate') {
      if (origin !== allowedOrigin || request.method !== 'POST') return new Response(null, { status: 403, headers });
      return withHeaders(await activate(request, env.SYNC_DB), headers);
    }
    const token = request.headers.get('Authorization')?.slice(7);
    if (!token || (token !== env.SYNC_TOKEN && !(await deviceAuthorized(token, env.SYNC_DB)))) {
      return new Response(null, { status: 401, headers });
    }
    return withHeaders(await sync(request, env), headers);
  }
};

const tokenFormat = /^[0-9a-f]{64}$/;

async function digest(token) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function deviceAuthorized(token, db) {
  if (!tokenFormat.test(token)) return false;
  return Boolean(await db.prepare('SELECT 1 FROM devices WHERE device_hash = ?').bind(await digest(token)).first());
}

async function activate(request, db) {
  let data;
  try {
    const body = await request.text();
    if (body.length > 512) return new Response(null, { status: 413 });
    data = JSON.parse(body);
  } catch {
    return new Response(null, { status: 400 });
  }
  if (!tokenFormat.test(data?.invite) || !tokenFormat.test(data?.device)) {
    return new Response(null, { status: 400 });
  }
  const [inviteHash, deviceHash] = await Promise.all([digest(data.invite), digest(data.device)]);
  const activated = await db.prepare(
    'UPDATE devices SET device_hash = ? WHERE invite_hash = ? AND expires_at >= ? AND (device_hash IS NULL OR device_hash = ?) RETURNING invite_hash'
  ).bind(deviceHash, inviteHash, Date.now(), deviceHash).first();
  return new Response(null, { status: activated ? 204 : 409 });
}

function withHeaders(response, headers) {
  const outgoing = new Response(response.body, response);
  for (const [name, value] of Object.entries(headers)) outgoing.headers.set(name, value);
  return outgoing;
}

async function sync(request, env) {
  if (request.method !== 'GET' && request.method !== 'PUT') {
    return new Response(null, { status: 405 });
  }
  const db = env.SYNC_DB;
  await db.prepare(
    'CREATE TABLE IF NOT EXISTS snapshot (id INTEGER PRIMARY KEY CHECK (id = 1), revision INTEGER NOT NULL, notes TEXT NOT NULL)'
  ).run();
  let saved = await db.prepare('SELECT revision, notes FROM snapshot WHERE id = 1').first();
  if (!saved) {
    const legacy = await env.CONTAS_DATA.get(env.SYNC_KEY, 'json');
    if (!Array.isArray(legacy?.notes)) return new Response(null, { status: 503 });
    await db.prepare('INSERT OR IGNORE INTO snapshot VALUES (1, 1, ?)')
      .bind(JSON.stringify(legacy.notes)).run();
    saved = await db.prepare('SELECT revision, notes FROM snapshot WHERE id = 1').first();
  }

  if (request.method === 'GET') {
    return Response.json({ revision: saved.revision, notes: JSON.parse(saved.notes) });
  }
  let data;
  try {
    const body = await request.text();
    if (body.length > 1000000) return new Response(null, { status: 413 });
    data = JSON.parse(body);
  } catch {
    return new Response(null, { status: 400 });
  }
  if (!Number.isSafeInteger(data?.revision) || !Array.isArray(data?.notes)) {
    return new Response(null, { status: 400 });
  }

  const updated = await db.prepare(
    'UPDATE snapshot SET revision = revision + 1, notes = ? WHERE id = 1 AND revision = ? RETURNING revision'
  ).bind(JSON.stringify(data.notes), data.revision).first();
  return updated ? Response.json(updated) : new Response(null, { status: 409 });
}
