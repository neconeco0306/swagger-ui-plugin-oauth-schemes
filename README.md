# swagger-ui-plugin-oauth-schemes

A [Swagger UI](https://github.com/swagger-api/swagger-ui) plugin for APIs with more than one OAuth provider or flow. `initOAuth` takes one `clientId` for everything. With this plugin, each security scheme, and each flow, can have its own `clientId`, scopes and other settings.

**[Try the demo](https://neconeco0306.github.io/swagger-ui-plugin-oauth-schemes/demo/)**

![The same login dialog without and with the plugin](https://raw.githubusercontent.com/neconeco0306/swagger-ui-plugin-oauth-schemes/main/screenshot.png)

- All options of [`initOAuth`](https://github.com/swagger-api/swagger-ui/blob/master/docs/usage/oauth2.md) work per scheme and per flow, including PKCE and `additionalQueryStringParams`.
- The values of one provider are not sent to another one, neither in the login page URL nor in the token request.
- Without `schemes`, `initOAuth` works as before.
- Swagger UI 4 and 5, with Swagger 2.0, OpenAPI 3.0 and 3.1, `oauth2` and `openIdConnect`. One file, no dependencies.

This is the feature asked for in [swagger-ui#4690](https://github.com/swagger-api/swagger-ui/issues/4690) and [#9313](https://github.com/swagger-api/swagger-ui/issues/9313).

## Setup

### HTML page

```html
<script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
<script src="https://cdn.jsdelivr.net/gh/neconeco0306/swagger-ui-plugin-oauth-schemes@1/index.js"></script>
<script>
  const ui = SwaggerUIBundle({
    url: '/openapi.json',
    dom_id: '#swagger-ui',
    plugins: [SwaggerUIOAuthSchemes],
  });

  ui.initOAuth({
    usePkceWithAuthorizationCodeGrant: true,
    schemes: {
      // the names from components.securitySchemes (or securityDefinitions)
      google: { clientId: 'docs-at-google', scopes: ['openid', 'email'] },
      company: {
        clientId: 'docs-at-company',
        flows: {
          clientCredentials: { clientId: 'test-machine', scopes: ['read'] },
        },
      },
    },
  });
</script>
```

### npm

```sh
npm install https://github.com/neconeco0306/swagger-ui-plugin-oauth-schemes/releases/download/v1.0.0/swagger-ui-plugin-oauth-schemes-1.0.0.tgz
```

```js
// swagger-ui-express
const oauthSchemes = require('swagger-ui-plugin-oauth-schemes');
const oauth = { schemes: { google: { clientId: 'docs-at-google' } } };
app.use('/docs', swaggerUi.serve, swaggerUi.setup(spec, { swaggerOptions: { plugins: [oauthSchemes], oauth } }));
```

```jsx
// swagger-ui-react
import oauthSchemes from 'swagger-ui-plugin-oauth-schemes';
const plugins = [oauthSchemes]; // outside of the component

<SwaggerUI
  url="/openapi.json"
  plugins={plugins}
  oauth2RedirectUrl="https://example.com/oauth2-redirect.html"
  onComplete={(ui) => ui.initOAuth({ schemes: { google: { clientId: 'docs-at-google' } } })}
/>
```

## Which value is used

1. What the user types in the dialog.
2. The entry in `flows`: `implicit`, `password`, `clientCredentials` or `authorizationCode`. These names also work for Swagger 2.0 and OpenID Connect.
3. The entry of the scheme.
4. The top level.

Two rules keep values with their provider:

- `clientId`, `clientSecret`, `scopes`, `realm` and `additionalQueryStringParams` at the top level are only for schemes that are **not** listed in `schemes`. To send none of them to a scheme, list it with `{}`. The other options, such as PKCE, are used for all schemes.
- If a flow has its own `clientId`, it does not get the `clientSecret` of the scheme.

An object or a list, such as `additionalQueryStringParams`, is replaced as a whole and not merged.

## Do not publish a client secret

Everything you pass to `initOAuth` is part of the page, so everyone who can open the page can read it. This plugin does not change that. Use `clientSecret` only for local development. For a published page, register a public client and use the authorization code flow with PKCE, or let users type their own secret.

With `persistAuthorization: true`, Swagger UI also saves the secret in `localStorage` after the login, even a typed one.

## Limits

- Schemes are found by name only. If the page can show several API definitions (`urls`, or `queryConfigEnabled`), a scheme with the same name gets the same values in all of them, whatever its URLs are. Only load definitions you trust.
- Changes made with `initOAuth` while the dialog is open are not shown until it is opened again.
- Finish one login before you open the next login window. Swagger UI remembers only the last window, so the code from the first one would go to the second provider.
- If a scheme has several flows, Swagger UI keeps one login for the scheme, not one per flow.
- `swagger-ui-react` 5.36.0 cannot use PKCE when it is bundled with esbuild, with or without this plugin: the login window does not open. See [swagger-ui#11181](https://github.com/swagger-api/swagger-ui/pull/11181).
- Frameworks that build the page for you need a way to add a plugin. I have only tested the setups above.
- The plugin wraps internal parts of Swagger UI (the `oauth2` component, `authorizeRequest` and `getConfigs`), so a future release may break it. It is tested with 5.36.0, 5.0.0 and 4.19.1.

## Development

`npm install && npx playwright install && npm test` runs real builds of Swagger UI 4 and 5, swagger-ui-express and swagger-ui-react in Chromium, Firefox and mobile WebKit. They log in at two fake OAuth providers, which record every request and verify PKCE.

Most of the code was written with AI (Claude) and is checked by these tests. This is not an official Swagger project.

## License

[MIT](LICENSE)
