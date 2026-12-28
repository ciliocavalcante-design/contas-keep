const allowedOrigin = 'https://ciliocavalcante-design.github.io';

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    const headers = {
      'Cache-Control': 'no-store',
      'Vary': 'Origin',
      'Access-Control-Allow-Origin': allowedOrigin,
      'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type'
    };
    if (new URL(request.url).pathname !== '/v2') return new Response(null, { status: 404, headers });
    if (origin && origin !== allowedOrigin) return new Response(null, { status: 403, headers });
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (!env.SYNC_TOKEN || request.headers.get('Authorization') !== 'Bearer ' + env.SYNC_TOKEN) {
      return new Response(null, { status: 401, headers });
    }
    const response = await sync(request, env);
    const outgoing = new Response(response.body, response);
    for (const [name, value] of Object.entries(headers)) outgoing.headers.set(name, value);
    return outgoing;
  }
};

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
