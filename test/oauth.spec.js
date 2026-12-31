const { test, expect } = require('@playwright/test');
const crypto = require('node:crypto');

const PAGES = { 'Swagger UI 5': '/dist5/page', 'Swagger UI 5.0': '/dist50/page', 'Swagger UI 4': '/dist4/page' };

// Every value names its owner, so a value at the wrong provider is easy to find.
const TOP = {
  clientId: 'top-id', clientSecret: 'top-secret', scopes: ['write'], realm: 'top-realm', appName: 'Top app',
  additionalQueryStringParams: { extra: 'top-extra' }, usePkceWithAuthorizationCodeGrant: true,
};
const ALPHA = { clientId: 'alpha-id', clientSecret: 'alpha-secret', scopes: 'read', realm: 'alpha-realm', additionalQueryStringParams: { audience: 'alpha-audience' } };
const BETA = { clientId: 'beta-id', clientSecret: 'beta-secret', scopes: ['read', 'write'], additionalQueryStringParams: { resource: 'beta-resource' } };
const BOTH = { ...TOP, schemes: { alpha: ALPHA, beta: BETA } };

async function open(page, base, oauth, options = {}) {
  const run = crypto.randomUUID();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base}?${new URLSearchParams({ run, oauth: JSON.stringify(oauth), ...options })}`);
  const dialog = () => page.locator('.auth-wrapper .btn.authorize').first().click();
  await dialog();
  const form = (scheme, flow = 'authorizationCode') => {
    const box = page.locator('.modal-ux .auth-container').filter({ has: page.getByRole('heading', { name: new RegExp(`^${scheme} \\(OAuth2, ${flow}( with PKCE)?\\)`) }) });
    const f = {
      box,
      id: box.locator('input[data-name=clientId]'),
      secret: box.locator('input[data-name=clientSecret]'),
      checked: () => box.locator('.scopes input').evaluateAll((all) => all.filter((x) => x.checked).map((x) => x.dataset.value)),
      submit: () => box.getByRole('button', { name: /^(Authorize|Apply given OAuth2 credentials)$/ }).click(),
      logout: () => box.getByRole('button', { name: /^(Logout|Remove authorization)$/ }).click(),
      done: () => expect(box.getByRole('heading', { name: 'Authorized', exact: true })).toBeVisible(),
      async popup() {
        const [popup] = await Promise.all([page.waitForEvent('popup'), f.submit()]);
        await popup.locator('#approve').waitFor();
        return popup;
      },
      async login() {
        const popup = await f.popup();
        await popup.locator('#approve').click();
        await f.done();
      },
    };
    return f;
  };
  const log = async () => (await page.request.get('/log/' + run)).json();
  return { form, log, errors, dialog, run };
}

// Everything one provider has seen, as text.
const seen = (log, provider) => JSON.stringify(log.filter((r) => r.provider === provider));

for (const [name, base] of Object.entries(PAGES)) {
  test.describe(name, () => {
    test.skip(({ browserName }) => name.endsWith('5.0') && browserName !== 'chromium');

    test('without the plugin, both providers get the same values', async ({ page }) => {
      const o = await open(page, base, BOTH, { off: 1 });
      for (const s of ['alpha', 'beta']) await o.form(s).login();
      const log = await o.log();
      for (const p of ['A', 'B']) expect(seen(log, p)).toContain('top-secret');
    });

    test('each provider gets its own values and nothing else', async ({ page }) => {
      const o = await open(page, base, BOTH);
      const [alpha, beta] = [o.form('alpha'), o.form('beta')];
      await expect(alpha.id).toHaveValue('alpha-id');
      await expect(alpha.secret).toHaveValue('alpha-secret');
      await expect(beta.id).toHaveValue('beta-id');
      expect(await alpha.checked()).toEqual(['read']);
      expect(await beta.checked()).toEqual(['read', 'write']);
      await alpha.login();
      await beta.login();

      const log = await o.log();
      expect(log.map((r) => r.provider + r.path)).toEqual(['A/authorize', 'A/token', 'B/authorize', 'B/token']);
      const [a1, a2, b1, b2] = log;
      expect(a1.query).toMatchObject({ client_id: 'alpha-id', scope: 'read', realm: 'alpha-realm', audience: 'alpha-audience', code_challenge_method: 'S256' });
      expect(a2.form).toMatchObject({ client_id: 'alpha-id', client_secret: 'alpha-secret' });
      expect(a2.query).toEqual({ audience: 'alpha-audience' });
      expect(b1.query).toMatchObject({ client_id: 'beta-id', scope: 'read write', resource: 'beta-resource', code_challenge_method: 'S256' });
      expect(b1.query.realm).toBeUndefined();
      expect(b2.form).toMatchObject({ client_id: 'beta-id', client_secret: 'beta-secret' });
      expect(b2.query).toEqual({ resource: 'beta-resource' });
      expect([a2.pkce, b2.pkce]).toEqual(['verified', 'verified']);
      expect(seen(log, 'A')).not.toMatch(/beta-|top-/);
      expect(seen(log, 'B')).not.toMatch(/alpha-|top-/);
      expect(o.errors).toEqual([]);

      // The API gets the token of the right provider.
      await page.locator('.modal-ux .close-modal').click();
      for (const [scheme, token] of [['alpha', 'token-A'], ['beta', 'token-B']]) {
        const op = page.locator(`.opblock[id$="-get_${scheme}"]`);
        await op.locator('.opblock-summary-control, .opblock-summary').first().click();
        await op.getByRole('button', { name: /^Try it out/ }).click();
        const wait = page.waitForRequest('**/api/' + scheme);
        await op.getByRole('button', { name: 'Execute' }).click();
        expect((await (await wait).allHeaders()).authorization).toBe('Bearer ' + token);
      }
    });

    test('a login that finishes during another one does not mix them up', async ({ page }) => {
      const o = await open(page, base, { ...TOP, schemes: { alpha: ALPHA, mixed: BETA } });
      const popup = await o.form('alpha').popup();
      await o.form('mixed', 'clientCredentials').submit();
      await o.form('mixed', 'clientCredentials').done();
      await popup.locator('#approve').click();
      await o.form('alpha').done();
      const log = await o.log();
      expect(log.map((r) => r.provider + r.path)).toEqual(['A/authorize', 'B/token', 'A/token']);
      expect(log[2]).toMatchObject({ pkce: 'verified', form: { client_id: 'alpha-id' }, query: { audience: 'alpha-audience' } });
      expect(seen(log, 'A')).not.toMatch(/beta-|top-/);
      expect(seen(log, 'B')).not.toMatch(/alpha-|top-/);
    });

    test('settings per flow', async ({ page }) => {
      const o = await open(page, base, {
        ...TOP,
        schemes: {
          mixed: {
            clientId: 'mixed-id', clientSecret: 'mixed-secret', scopes: 'read',
            flows: {
              clientCredentials: { clientId: 'machine-id', scopes: ['write'], additionalQueryStringParams: { audience: 'machine-audience' } },
              password: { clientId: 'pass-id', clientSecret: 'pass-secret' },
              authorizationCode: { usePkceWithAuthorizationCodeGrant: false, useBasicAuthenticationWithAccessCodeGrant: true },
            },
          },
        },
      });
      const machine = o.form('mixed', 'clientCredentials');
      await expect(machine.id).toHaveValue('machine-id');
      await expect(machine.secret).toHaveValue(''); // the secret of mixed-id is not combined with machine-id
      await machine.secret.fill('typed-secret');
      await machine.submit();
      await machine.done();
      await machine.logout();

      const password = o.form('mixed', 'password');
      await password.box.locator('input[data-name=username]').fill('neko');
      await password.box.locator('input[data-name=password]').fill('nyan');
      await password.submit();
      await password.done();
      await password.logout();

      await o.form('mixed', 'implicit').login();
      await o.form('mixed', 'implicit').logout();
      await o.form('mixed').login();

      const [cc, pw, implicit, code, token, ...rest] = await o.log();
      expect(rest).toEqual([]);
      expect(cc).toMatchObject({ provider: 'B', basic: 'machine-id:typed-secret', form: { grant_type: 'client_credentials', scope: 'write' }, query: { audience: 'machine-audience' } });
      expect(JSON.stringify(cc)).not.toMatch(/mixed-|pass-|top-/);
      expect(pw).toMatchObject({ provider: 'A', basic: 'pass-id:pass-secret', form: { grant_type: 'password', scope: 'read', username: 'neko', password: 'nyan' }, query: {} });
      expect(implicit).toMatchObject({ path: '/authorize', query: { response_type: 'token', client_id: 'mixed-id', scope: 'read' } });
      expect(code.query.client_id).toBe('mixed-id');
      expect(code.query.code_challenge).toBeUndefined(); // turned off for this flow
      expect(token.basic).toBe('mixed-id:mixed-secret');
      expect(token.form.client_secret).toBeUndefined();
      expect(token.failed).toBeUndefined();
      expect(o.errors).toEqual([]);
    });

    test('after a login with one flow, the other flows still start with their own values', async ({ page }) => {
      const flows = { clientCredentials: { clientId: 'machine-id', clientSecret: 'machine-secret' }, authorizationCode: { clientId: 'web-id' } };
      const o = await open(page, base, { schemes: { mixed: { flows } } });
      const machine = o.form('mixed', 'clientCredentials');
      await machine.submit();
      await machine.done();
      await page.locator('.modal-ux .close-modal').click();
      await o.dialog();
      await machine.logout();
      await expect(o.form('mixed').id).toHaveValue('web-id');
      await expect(o.form('mixed').secret).toHaveValue('');
      await o.form('mixed').login();
      expect(seen(await o.log(), 'A')).not.toContain('machine-');
    });

    test('schemes that are not listed use the top level', async ({ page }) => {
      const o = await open(page, base, { ...TOP, schemes: { alpha: ALPHA } });
      await o.form('beta').login();
      await expect(o.form('toString').id).toHaveValue('top-id'); // also with a name that every object has
      const log = await o.log();
      expect(log).toHaveLength(2);
      expect(seen(log, 'B')).not.toContain('alpha-');
      expect(log[1]).toMatchObject({ pkce: 'verified', form: { client_id: 'top-id', client_secret: 'top-secret' }, query: { extra: 'top-extra' } });
    });

    test('an empty entry keeps the top level away', async ({ page }) => {
      test.slow();
      for (const alpha of [{}, null, 'text', { flows: null }, { flows: { authorizationCode: null } }]) {
        const o = await open(page, base, { ...TOP, schemes: { alpha } });
        await expect(o.form('alpha').id).toHaveValue('');
        await o.form('alpha').login();
        const log = await o.log();
        expect(seen(log, 'A')).not.toContain('top-');
        expect(log[1].pkce).toBe('verified'); // PKCE is not a value of one provider, so it stays on
        expect(o.errors).toEqual([]);
      }
    });

    test('typed values win', async ({ page }) => {
      const o = await open(page, base, BOTH);
      const alpha = o.form('alpha');
      await alpha.id.fill('typed-id');
      await alpha.secret.fill('typed-secret');
      await alpha.login();
      expect((await o.log())[1].form).toMatchObject({ client_id: 'typed-id', client_secret: 'typed-secret' });
    });

    test('without `schemes`, the requests are the same as without the plugin', async ({ page }) => {
      test.slow();
      const logs = [];
      for (const options of [{ off: 1 }, {}]) {
        logs.push([]);
        for (const oauth of [TOP, { clientId: 'plain-id' }, { ...TOP, usePkceWithAuthorizationCodeGrant: false, useBasicAuthenticationWithAccessCodeGrant: true }]) {
          const o = await open(page, base, oauth, options);
          await o.form('alpha').login();
          await o.form('mixed', 'implicit').login();
          await o.form('mixed', 'implicit').logout();
          await o.form('mixed', 'clientCredentials').submit();
          await o.form('mixed', 'clientCredentials').done();
          const log = await o.log();
          expect(log).toHaveLength(4);
          for (const r of log) {
            // These are new for every login.
            for (const k of ['state', 'code_challenge']) if (r.query[k]) r.query[k] = 'set';
            for (const k of ['code', 'code_verifier']) if (r.form[k]) r.form[k] = 'set';
            delete r.headers['content-length'];
          }
          logs.at(-1).push(log);
        }
      }
      expect(logs[1]).toEqual(logs[0]);
      expect(logs[1][0][1].pkce).toBe('verified');
    });

    test('Swagger 2.0', async ({ page }) => {
      const o = await open(page, base, { ...TOP, schemes: { alpha: { flows: { authorizationCode: ALPHA } }, beta: { flows: { application: BETA } } } }, { s: 'swagger2' });
      await o.form('alpha', 'accessCode').login();
      await o.form('beta', 'application').submit();
      await o.form('beta', 'application').done();
      const log = await o.log();
      expect(log[1]).toMatchObject({ pkce: 'verified', form: { client_id: 'alpha-id' }, query: { audience: 'alpha-audience' } });
      expect(log[2]).toMatchObject({ provider: 'B', basic: 'beta-id:beta-secret', query: { resource: 'beta-resource' } });
      expect(seen(log, 'A')).not.toMatch(/beta-|top-/);
      expect(seen(log, 'B')).not.toMatch(/alpha-|top-/);
    });

    test('OpenID Connect', async ({ page }) => {
      const o = await open(page, base, { ...TOP, schemes: { alpha: { flows: { authorizationCode: ALPHA } }, beta: { flows: { clientCredentials: BETA } } } }, { s: 'oidc' });
      await expect(o.form('alpha', 'authorization_code').id).toHaveValue('alpha-id');
      await o.form('alpha', 'authorization_code').login();
      await o.form('beta', 'client_credentials').submit();
      await o.form('beta', 'client_credentials').done();
      const log = (await o.log()).filter((r) => !r.path.startsWith('/.well-known'));
      expect(log[1]).toMatchObject({ pkce: 'verified', form: { client_id: 'alpha-id' } });
      expect(log[2].basic).toBe('beta-id:beta-secret');
      expect(seen(log, 'A')).not.toMatch(/beta-|top-/);
      expect(seen(log, 'B')).not.toMatch(/alpha-|top-/);
    });
  });
}

test('OpenAPI 3.1', async ({ page }) => {
  const o = await open(page, '/dist5/page', BOTH, { s: 'oas31' });
  await o.form('beta').login();
  const log = await o.log();
  expect(log[1]).toMatchObject({ pkce: 'verified', form: { client_id: 'beta-id' } });
  expect(seen(log, 'B')).not.toMatch(/alpha-|top-/);
});

for (const url of ['/express/', '/react']) {
  test(url, async ({ page }) => {
    // swagger-ui-react 5.36.0 cannot use PKCE in this bundle, with or without a plugin (swagger-ui#11181).
    const pkce = url !== '/react';
    const o = await open(page, url, { ...BOTH, usePkceWithAuthorizationCodeGrant: pkce });
    await o.form('alpha').login();
    await o.form('beta').login();
    const log = await o.log();
    expect([log[1].pkce, log[3].pkce]).toEqual(pkce ? ['verified', 'verified'] : [undefined, undefined]);
    expect([log[1].form.client_id, log[3].form.client_id]).toEqual(['alpha-id', 'beta-id']);
    expect(seen(log, 'A')).not.toMatch(/beta-|top-/);
    expect(seen(log, 'B')).not.toMatch(/alpha-|top-/);
    expect(o.errors).toEqual([]);
  });
}

// For the README: what Swagger UI itself does, with or without the plugin.
test('two login windows at once are mixed up by Swagger UI', async ({ page }) => {
  for (const options of [{ off: 1 }, {}]) {
    const o = await open(page, '/dist5/page', BOTH, options);
    const popup = await o.form('alpha').popup();
    await o.form('beta').popup();
    await popup.locator('#approve').click();
    await expect.poll(async () => (await o.log()).filter((r) => r.path === '/token').map((r) => r.provider + ' ' + r.failed)).toEqual(['B unknown code']);
  }
});

test('persistAuthorization stores the secret in the browser', async ({ page }) => {
  const o = await open(page, '/dist5/page', BOTH, { persist: 1 });
  await o.form('alpha').login();
  expect(await page.evaluate(() => localStorage.getItem('authorized'))).toContain('alpha-secret');
});

// Makes the picture in the README, and phone screenshots.
test('picture', async ({ page }, info) => {
  const phone = info.project.name === 'iphone';
  const shots = [];
  for (const off of ['?off', '']) {
    await page.setViewportSize(phone ? { width: 320, height: 1600 } : { width: 640, height: 1600 });
    await page.goto('/demo/' + off);
    await page.locator('.auth-wrapper .btn.authorize').first().click();
    await expect(page.locator('.modal-ux input[data-name=clientId]').nth(1)).toHaveValue(off ? 'one-id-for-all' : 'docs-at-shop');
    await page.addStyleTag({ content: '.dialog-ux .modal-ux{top:0!important;transform:translate(-50%,0)!important;border-radius:0!important}.dialog-ux .modal-ux-content{max-height:none!important}' });
    const png = await page.locator('.modal-ux').screenshot(phone ? { path: `shots/iphone${off ? '-stock' : ''}.png` } : {});
    shots.push('data:image/png;base64,' + png.toString('base64'));
  }
  if (info.project.name !== 'chromium') return;
  await page.setViewportSize({ width: 1500, height: 1200 });
  await page.setContent(`<style>body{margin:0;padding:24px;display:flex;gap:24px;background:#fff;font:600 20px sans-serif;color:#3b4151;width:max-content}
    p{margin:0 0 12px}img{display:block}</style>
    <div><p>Swagger UI</p><img src="${shots[0]}"></div><div><p>With this plugin</p><img src="${shots[1]}"></div>`);
  await page.locator('body').screenshot({ path: 'shots/readme.png' });
});

test('demo', async ({ page }, info) => {
  await page.goto('/demo/');
  await page.locator('.auth-wrapper .btn.authorize').first().click();
  const shop = page.locator('.modal-ux .auth-container').nth(1);
  await expect(shop.locator('input[data-name=clientId]')).toHaveValue('docs-at-shop');
  await page.screenshot({ path: `shots/demo-${info.project.name}.png` });
  const [popup] = await Promise.all([page.waitForEvent('popup'), shop.getByRole('button', { name: 'Apply given OAuth2 credentials' }).click()]);
  await expect(popup.locator('dl')).toContainText('docs-at-shop');
  await expect(popup.locator('dl')).toContainText('S256');
  await popup.screenshot({ path: `shots/demo-login-${info.project.name}.png` });
});
