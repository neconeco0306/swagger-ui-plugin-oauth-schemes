import plugin = require('..');
const config: plugin.Config = {
  clientId: 'a',
  schemes: { google: { clientId: 'b', scopes: ['openid'], flows: { clientCredentials: { clientId: 'c' } } } },
};
// @ts-expect-error a flow that does not exist
const wrong: plugin.Config = { schemes: { google: { flows: { code: {} } } } };
export default [plugin, config, wrong];
