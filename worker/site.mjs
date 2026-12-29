const siteOrigin = 'https://contas-keep-sync.ciliocavalcante.workers.dev';
const apiOrigin = 'https://contas-keep-api.ciliocavalcante.workers.dev';
const githubOrigin = 'https://ciliocavalcante-design.github.io';
const assetBase = 'https://raw.githubusercontent.com/ciliocavalcante-design/contas-keep/c73947570dca6c6fcc55f6252eccebf87c607e96/';
const assets = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css']
};
const apiMethods = {
  '/v2': ['GET', 'PUT'],
  '/password/login': ['POST'],
  '/password/setup': ['POST']
};
const securityHeaders = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY'
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.origin !== siteOrigin) return new Response(null, { status: 404 });
    const method = request.method;
    const path = url.pathname;
    if (Object.hasOwn(apiMethods, path)) {
      if (!apiMethods[path].includes(method)) return new Response(null, { status: 405 });
      const origin = request.headers.get('Origin');
      if ((origin && origin !== siteOrigin) || (method !== 'GET' && origin !== siteOrigin)) {
        return new Response(null, { status: 403 });
      }
      const headers = new Headers({ Origin: githubOrigin });
      for (const name of ['Authorization', 'Content-Type']) {
        const value = request.headers.get(name);
        if (value) headers.set(name, value);
      }
      const upstream = await env.API.fetch(new Request(apiOrigin + path, {
        method, headers, body: request.body, redirect: 'manual'
      }));
      const responseHeaders = new Headers(securityHeaders);
      const contentType = upstream.headers.get('Content-Type');
      if (contentType) responseHeaders.set('Content-Type', contentType);
      return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
    }

    if (!Object.hasOwn(assets, path)) return new Response(null, { status: 404 });
    if (method !== 'GET' && method !== 'HEAD') return new Response(null, { status: 405 });
    const [filename, type] = assets[path];
    const upstream = await fetch(assetBase + filename, { method, redirect: 'manual' });
    if (!upstream.ok || upstream.status >= 300) return new Response('Site temporariamente indisponível.', { status: 502 });
    const headers = { ...securityHeaders, 'Content-Type': type + '; charset=utf-8' };
    if (method === 'HEAD' || filename !== 'app.js') return new Response(upstream.body, { headers });

    const script = await upstream.text();
    const hostSetting = "const cloudHost = 'contas-keep-api.ciliocavalcante.workers.dev';";
    const authSetting = 'const privateSession = location.hostname === cloudHost;';
    if (!script.includes(hostSetting) || !script.includes(authSetting)) {
      return new Response('Interface incompatível.', { status: 502 });
    }
    return new Response(script
      .replace(hostSetting, 'const cloudHost = location.host;')
      .replace(authSetting, 'const privateSession = false;'), { headers });
  }
};
