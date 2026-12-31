// API definitions. Two providers on two ports; the run id in the path keeps the logs of parallel tests apart.
const A = 'http://localhost:4181';
const B = 'http://localhost:4182';
const scopes = { read: 'Read', write: 'Write' };

const base = (extra) => ({ info: { title: 'Library', version: '1.0' }, ...extra });
const get = (scheme) => ({ get: { operationId: 'get_' + scheme, security: [{ [scheme]: [] }], responses: { 200: { description: 'OK' } } } });

module.exports = (name, run) => {
  const a = { authorizationUrl: `${A}/${run}/authorize`, tokenUrl: `${A}/${run}/token` };
  const b = { authorizationUrl: `${B}/${run}/authorize`, tokenUrl: `${B}/${run}/token` };
  const code = (p) => ({ authorizationCode: { ...p, scopes } });
  const oas3 = (openapi) => base({
    openapi,
    servers: [{ url: '/api' }],
    paths: { '/alpha': get('alpha'), '/beta': get('beta') },
    components: {
      securitySchemes: {
        alpha: { type: 'oauth2', flows: code(a) },
        beta: { type: 'oauth2', flows: code(b) },
        mixed: {
          type: 'oauth2',
          flows: {
            implicit: { authorizationUrl: a.authorizationUrl, scopes },
            password: { tokenUrl: a.tokenUrl, scopes },
            clientCredentials: { tokenUrl: b.tokenUrl, scopes },
            ...code(a),
          },
        },
        toString: { type: 'oauth2', flows: code(b) },
        key: { type: 'apiKey', in: 'header', name: 'X-Key' },
      },
    },
  });
  return {
    oas30: () => oas3('3.0.3'),
    oas31: () => oas3('3.1.0'),
    oidc: () => base({
      openapi: '3.0.3',
      paths: { '/alpha': get('alpha') },
      components: {
        securitySchemes: {
          alpha: { type: 'openIdConnect', openIdConnectUrl: `${A}/${run}/.well-known/openid-configuration` },
          beta: { type: 'openIdConnect', openIdConnectUrl: `${B}/${run}/.well-known/openid-configuration` },
        },
      },
    }),
    swagger2: () => base({
      swagger: '2.0',
      basePath: '/api',
      paths: { '/alpha': get('alpha') },
      securityDefinitions: {
        alpha: { type: 'oauth2', flow: 'accessCode', ...a, scopes },
        beta: { type: 'oauth2', flow: 'application', tokenUrl: b.tokenUrl, scopes },
      },
    }),
  }[name]();
};
