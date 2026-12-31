/*! swagger-ui-plugin-oauth-schemes | MIT */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SwaggerUIOAuthSchemes = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Everything lives inside this one function on purpose: swagger-ui-express sends plugins to the
  // browser as source text, so nothing outside of it may be used here.
  return function SwaggerUIOAuthSchemes(system) {
    var h = system.React.createElement;

    // These belong to one provider. A scheme listed in `schemes` never gets them from the top level.
    var PRIVATE = ['clientId', 'clientSecret', 'scopes', 'realm', 'additionalQueryStringParams'];

    // Swagger 2.0 and OpenID Connect use other names for the flows of OpenAPI 3.
    var FLOWS = {
      application: 'clientCredentials',
      client_credentials: 'clientCredentials',
      accessCode: 'authorizationCode',
      authorization_code: 'authorizationCode',
    };

    // Scheme and flow names come from the API definition, so "constructor" must not find anything.
    function own(object, key) {
      return !!object && typeof object === 'object' && Object.prototype.hasOwnProperty.call(object, key);
    }
    function flowName(name) { return own(FLOWS, name) ? FLOWS[name] : name; }

    function copy(target, source, skip) {
      if (source && typeof source === 'object') {
        Object.keys(source).forEach(function (key) {
          if (skip.indexOf(key) === -1 && source[key] !== undefined) target[key] = source[key];
        });
      }
      return target;
    }

    function isListed(configs, name) { return own(configs, 'schemes') && own(configs.schemes, name); }

    // The settings for one flow of one scheme, in the shape that Swagger UI expects from initOAuth.
    function configsFor(configs, name, flow) {
      if (!isListed(configs, name)) return configs;
      var scheme = configs.schemes[name];
      var result = copy({}, configs, PRIVATE.concat('schemes'));
      copy(result, scheme, ['flows']);
      var flows = own(scheme, 'flows') && scheme.flows;
      Object.keys(flows && typeof flows === 'object' ? flows : {}).forEach(function (key) {
        if (flowName(key) !== flowName(flow)) return;
        // A secret belongs to its client_id. Do not combine it with another one.
        if (own(flows[key], 'clientId')) delete result.clientSecret;
        copy(result, flows[key], []);
      });
      return result;
    }

    function wrapOauth2(Original) {
      return function Oauth2WithOwnConfigs(props) {
        var name = props.name;
        var schema = props.schema;
        var flow = schema.get('flow');
        if (!isListed(props.authSelectors.getConfigs(), name)) return h(Original, props);

        // The form starts with the values of the last login to this scheme. Skip them if that was another flow.
        var authorized = props.authorized;
        if (authorized && authorized.getIn([name, 'schema', 'flow']) !== flow) authorized = authorized.delete(name);

        return h(Original, Object.assign({}, props, {
          // The form reads its settings only once, so another flow or server needs a new form.
          key: JSON.stringify([name, flow, schema.get('authorizationUrl'), schema.get('tokenUrl')]),
          authorized: authorized,
          authSelectors: Object.assign({}, props.authSelectors, {
            getConfigs: function () { return configsFor(props.authSelectors.getConfigs(), name, flow); },
          }),
        }));
      };
    }

    // The token request reads the settings again, from the store and before it returns.
    var current = null;

    function authorizeRequest(original) {
      return function (data) {
        var schema = data && data.auth && data.auth.schema;
        var previous = current;
        current = { name: data && data.name, flow: schema && schema.get ? schema.get('flow') : undefined };
        try {
          return original(data);
        } finally {
          current = previous;
        }
      };
    }

    function getConfigs(original) {
      return function () {
        var configs = original();
        return current ? configsFor(configs, current.name, current.flow) : configs;
      };
    }

    return {
      wrapComponents: { oauth2: wrapOauth2 },
      statePlugins: {
        auth: {
          wrapActions: { authorizeRequest: authorizeRequest },
          wrapSelectors: { getConfigs: getConfigs },
        },
      },
    };
  };
});
