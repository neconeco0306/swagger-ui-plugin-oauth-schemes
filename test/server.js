// Serves real Swagger UI builds, and two OAuth providers that write down everything they receive.
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const esbuild = require('esbuild');
const swaggerUi = require('swagger-ui-express');
const dir = path.resolve(process.env.PLUGIN_DIR || path.join(__dirname, '..'));
const plugin = require(dir);
const spec = require('./specs');

const log = {}; // run id -> requests

function provider(id, port) {
  const app = express();
  const codes = {};
  app.use(express.text({ type: '*/*' }));
  app.use((req, res, next) => {
    res.set({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*, Authorization' });
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });
  app.use('/:run', (req, res, next) => {
    const basic = /^Basic (.*)$/.exec(req.headers.authorization || '');
    (log[req.params.run] ||= []).push({
      provider: id,
      path: req.path,
      query: req.query,
      form: typeof req.body === 'string' ? Object.fromEntries(new URLSearchParams(req.body)) : {},
      basic: basic ? Buffer.from(basic[1], 'base64').toString() : null,
      headers: req.headers,
    });
    next();
  });
  app.get('/:run/.well-known/openid-configuration', (req, res) => {
    const url = `http://localhost:${port}/${req.params.run}`;
    res.json({
      issuer: url, authorization_endpoint: url + '/authorize', token_endpoint: url + '/token',
      scopes_supported: ['read', 'write'], grant_types_supported: ['authorization_code', 'client_credentials'],
    });
  });
  // A page with a button, so that a test decides when the login finishes.
  app.get('/:run/authorize', (req, res) => {
    const { redirect_uri, state, response_type, code_challenge, code_challenge_method, client_id } = req.query;
    const to = new URL(redirect_uri);
    if (response_type === 'code') {
      const code = crypto.randomUUID();
      codes[code] = { code_challenge, code_challenge_method, client_id, redirect_uri };
      to.search = new URLSearchParams({ code, state });
    } else {
      to.hash = new URLSearchParams({ access_token: 'token-' + id, token_type: 'bearer', state });
    }
    res.send(`<a id="approve" href="${to.href.replace(/&/g, '&amp;')}">Approve</a>`);
  });
  app.post('/:run/token', (req, res) => {
    const form = Object.fromEntries(new URLSearchParams(req.body));
    const entry = log[req.params.run].at(-1);
    if (form.grant_type === 'authorization_code') {
      const code = codes[form.code];
      delete codes[form.code];
      const fail = (error) => { entry.failed = error; res.status(400).json({ error }); };
      if (!code) return fail('unknown code');
      if ((code.client_id || '') !== (form.client_id || '') || code.redirect_uri !== form.redirect_uri) return fail('other client');
      if (code.code_challenge) {
        const hash = crypto.createHash('sha256').update(form.code_verifier || '').digest('base64url');
        if (code.code_challenge_method !== 'S256' || hash !== code.code_challenge) return fail('pkce');
        entry.pkce = 'verified';
      }
    }
    res.json({ access_token: 'token-' + id, token_type: 'bearer' });
  });
  app.listen(port);
}
provider('A', 4181);
provider('B', 4182);

const app = express();
const html = (head, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>API</title>
<meta name="viewport" content="width=device-width, initial-scale=1">${head}</head><body><div id="ui"></div>${body}</body></html>`;

app.get('/log/:run', (req, res) => res.json(log[req.params.run] || []));
app.get('/plugin.js', (req, res) => res.sendFile(path.join(dir, 'index.js')));
app.get('/spec/:name/:run', (req, res) => res.json(spec(req.params.name, req.params.run)));
app.get('/index.js', (req, res) => res.sendFile(path.join(dir, 'index.js')));
app.use('/demo', express.static(path.join(__dirname, '../demo')));
app.use('/api', (req, res) => res.json({ authorization: req.headers.authorization || null }));

for (const v of ['4', '5', '50']) {
  app.get(`/dist${v}/page`, (req, res) => {
    const { s = 'oas30', run = 'none', off, oauth, persist } = req.query;
    const js = (x) => JSON.stringify(x).replace(/</g, '\\u003c');
    res.send(html('<link rel="stylesheet" href="swagger-ui.css">', `
<script src="swagger-ui-bundle.js"></script><script src="swagger-ui-standalone-preset.js"></script><script src="/plugin.js"></script>
<script>
  const freeze = (x) => { if (x && typeof x === 'object') { Object.values(x).forEach(freeze); Object.freeze(x); } return x; };
  const ui = SwaggerUIBundle({
    dom_id: '#ui', url: ${js(`/spec/${s}/${run}`)}, persistAuthorization: ${!!persist},
    presets: [SwaggerUIBundle.presets.apis, SwaggerUIStandalonePreset], layout: 'StandaloneLayout',
    plugins: [SwaggerUIBundle.plugins.DownloadUrl${off ? '' : ', SwaggerUIOAuthSchemes'}],
  });
  ${oauth ? `ui.initOAuth(freeze(${js(JSON.parse(oauth))}));` : ''}
</script>`));
  });
  app.use('/dist' + v, express.static(path.dirname(require.resolve(`swagger-ui-dist${v}/package.json`))));
}

app.use('/express', swaggerUi.serve, (req, res, next) => swaggerUi.setup(spec('oas30', req.query.run || 'none'), {
  swaggerOptions: { plugins: [plugin], oauth: JSON.parse(req.query.oauth || '{}') },
})(req, res, next));

app.get('/react.js', async (req, res) => {
  const out = await esbuild.build({
    stdin: {
      resolveDir: __dirname,
      contents: `
        import { createElement } from 'react';
        import { createRoot } from 'react-dom/client';
        import SwaggerUI from 'swagger-ui-react';
        import oauthSchemes from ${JSON.stringify(dir)};
        const query = new URLSearchParams(location.search);
        createRoot(document.getElementById('ui')).render(createElement(SwaggerUI, {
          url: '/spec/oas30/' + query.get('run'), plugins: [oauthSchemes],
          oauth2RedirectUrl: location.origin + '/dist5/oauth2-redirect.html',
          onComplete: (ui) => ui.initOAuth(JSON.parse(query.get('oauth'))),
        }));`,
    },
    bundle: true, write: false, format: 'iife', define: { global: 'window', 'process.env.NODE_ENV': '"production"' },
  });
  res.type('js').send(out.outputFiles[0].text);
});
app.get('/react', (req, res) => res.send(html('<link rel="stylesheet" href="/dist5/swagger-ui.css">', '<script src="/react.js"></script>')));

app.listen(4173);
