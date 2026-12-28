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
    const response = await env.SYNC_STATE.getByName('contas-keep').fetch(request);
    const outgoing = new Response(response.body, response);
    for (const [name, value] of Object.entries(headers)) outgoing.headers.set(name, value);
    return outgoing;
  }
};

export class SyncState {
  constructor(ctx) {
    this.storage = ctx.storage;
  }

  async fetch(request) {
    if (request.method === 'GET') {
      return Response.json(await this.storage.get('snapshot') ?? { revision: 0, notes: [] });
    }
    if (request.method !== 'PUT') return new Response(null, { status: 405 });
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
    return this.storage.transaction(async transaction => {
      const saved = await transaction.get('snapshot');
      const revision = saved?.revision ?? 0;
      if (data.revision !== revision) return new Response(null, { status: 409 });
      await transaction.put('snapshot', { revision: revision + 1, notes: data.notes });
      return Response.json({ revision: revision + 1 });
    });
  }
}
