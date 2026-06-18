import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  Currency,
  ProductType,
  Shopier,
  ShopierApiClient,
  ShopierOsbClient,
  ShopierPaymentFlow,
  SignatureValidationError,
  resolvePatCredentials,
  verifyAndParseWebhook,
} from '@nopeion/shopier';

loadEnvFile();

const port = Number(process.env.PORT || 3000);

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

    if (req.method === 'GET' && url.pathname === '/') {
      sendHtml(res, renderHomePage());
      return;
    }

    if (req.method === 'GET' && url.pathname === '/health') {
      sendJson(res, { ok: true });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/checkout') {
      const body = await readFormBody(req);
      sendHtml(res, createCheckout(body));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/callback') {
      const body = await readFormBody(req);
      sendJson(res, verifyClassicCallback(body));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/orders/list') {
      await handleJsonAction(res, async () => {
        const body = await readFormBody(req);
        const client = createApiClient(body);
        return client.orders.list({
          limit: numberOrUndefined(body.limit),
          page: numberOrUndefined(body.page),
          fulfillmentStatus: enumOrUndefined(body.fulfillmentStatus),
          refundType: enumOrUndefined(body.refundType),
          customerEmail: optionalString(body.customerEmail),
          productId: optionalString(body.productId),
        });
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/payments/create-link') {
      await handleJsonAction(res, async () => {
        const body = await readFormBody(req);
        const flow = new ShopierPaymentFlow({
          client: createApiClient(body),
          shopSlug: optionalString(body.shopSlug) ?? process.env.SHOPIER_SHOP_SLUG,
          defaultImageUrl: process.env.SHOPIER_PLAYGROUND_IMAGE_URL,
        });
        return flow.createPaymentLink({
          title: requiredString(body.title, 'title'),
          amount: requiredString(body.amount, 'amount'),
          currency: enumOrUndefined(body.currency) ?? 'TRY',
          imageUrl: optionalString(body.imageUrl),
          customNote: optionalString(body.customNote),
          orderId: optionalString(body.orderId),
          fastPay: body.fastPay === 'on',
        });
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/orders/get') {
      await handleJsonAction(res, async () => {
        const body = await readFormBody(req);
        const client = createApiClient(body);
        return client.orders.get(requiredString(body.orderId, 'orderId'));
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/refunds/create') {
      await handleJsonAction(res, async () => {
        const body = await readFormBody(req);
        const client = createApiClient(body);
        return client.refunds.create({
          orderId: requiredString(body.orderId, 'orderId'),
          amount: requiredString(body.amount, 'amount'),
          note: optionalString(body.note),
        });
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/webhooks/verify') {
      await handleJsonAction(res, async () => {
        const body = await readFormBody(req);
        return verifyAndParseWebhook({
          webhookToken: optionalString(body.webhookToken) ?? process.env.SHOPIER_WEBHOOK_TOKEN,
          body: requiredString(body.rawBody, 'rawBody'),
          headers: {
            'shopier-event': requiredString(body.event, 'event'),
            'shopier-webhook-id': optionalString(body.webhookId),
            'shopier-timestamp': optionalString(body.timestamp),
            'shopier-signature': requiredString(body.signature, 'signature'),
            'shopier-account-id': optionalString(body.accountId),
            'shopier-api-version': optionalString(body.apiVersion),
          },
        });
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/osb/verify') {
      await handleJsonAction(res, async () => {
        const body = await readFormBody(req);
        const client = new ShopierOsbClient({
          credentialName: optionalString(body.credentialName),
        });
        return client.handle({
          res: requiredString(body.res, 'res'),
          hash: requiredString(body.hash, 'hash'),
        });
      });
      return;
    }

    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  } catch (error) {
    const status = error instanceof SignatureValidationError ? 400 : 500;
    sendHtml(res, renderError(error), status);
  }
});

server.listen(port, () => {
  console.log(`Shopier playground: http://localhost:${port}`);
});

function createCheckout(body) {
  const shopier = new Shopier({
    credentialName: optionalString(body.credentialName),
  });
  const amount = Number(body.amount || 10);
  const currency = Number(body.currency ?? Currency.TL);
  const platformOrderId = body.platformOrderId || `playground-${Date.now()}`;

  const checkout = shopier.createPayment({
    amount,
    currency,
    buyer: {
      id: body.buyerId || 'playground-user',
      platformOrderId,
      firstName: body.firstName || 'Test',
      lastName: body.lastName || 'User',
      email: body.email || process.env.SHOPIER_PLAYGROUND_EMAIL || 'test@example.com',
      phone: body.phone || process.env.SHOPIER_PLAYGROUND_PHONE || '05000000000',
      productName: body.productName || 'Shopier Playground Product',
      productType: ProductType.DOWNLOADABLE_VIRTUAL,
    },
  });

  return checkout.html;
}

function verifyClassicCallback(body) {
  const shopier = new Shopier({
    credentialName: optionalString(body.credentialName),
  });
  const result = shopier.verifyCallback(body);

  return {
    ok: result.success,
    status: result.status,
    platformOrderId: result.platformOrderId,
    paymentId: result.paymentId,
    raw: result.raw,
  };
}

function createApiClient(body) {
  const credentialName = optionalString(body.credentialName);

  if (credentialName) {
    return new ShopierApiClient(resolvePatCredentials({ credentialName }));
  }

  return new ShopierApiClient({});
}

async function handleJsonAction(res, action) {
  try {
    sendJson(res, { ok: true, data: await action() });
  } catch (error) {
    sendJson(res, {
      ok: false,
      error: error instanceof Error ? error.message : 'Unknown error',
      details: typeof error?.toSafeJSON === 'function' ? error.toSafeJSON() : undefined,
    }, 400);
  }
}

function renderHomePage() {
  const defaultOrderId = `playground-${Date.now()}`;
  const sampleWebhookBody = JSON.stringify({ id: 'order-123', status: 'paid' }, null, 2);

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Shopier Playground</title>
  <style>
    :root {
      color-scheme: light;
      --bg: #f5f7fb;
      --ink: #18202f;
      --muted: #5a6475;
      --line: #d8dee9;
      --panel: #ffffff;
      --accent: #0f766e;
      --accent-2: #334155;
      --danger: #b42318;
      --code: #eef2f7;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: Arial, sans-serif;
      color: var(--ink);
      background: var(--bg);
    }
    header {
      padding: 24px clamp(16px, 4vw, 40px);
      border-bottom: 1px solid var(--line);
      background: #fff;
    }
    header h1 {
      margin: 0;
      font-size: 24px;
      line-height: 1.2;
      letter-spacing: 0;
    }
    header p {
      margin: 8px 0 0;
      max-width: 860px;
      color: var(--muted);
      line-height: 1.5;
    }
    main {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(320px, 420px);
      gap: 18px;
      width: min(1280px, 100%);
      padding: 18px clamp(12px, 3vw, 28px) 28px;
      margin: 0 auto;
    }
    section {
      background: var(--panel);
      border: 1px solid var(--line);
      border-radius: 8px;
      padding: 18px;
    }
    .stack { display: grid; gap: 18px; }
    h2 {
      margin: 0 0 14px;
      font-size: 17px;
      letter-spacing: 0;
    }
    form {
      display: grid;
      gap: 12px;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px;
    }
    .grid-3 {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 12px;
    }
    label {
      display: grid;
      gap: 6px;
      font-size: 13px;
      font-weight: 700;
      color: var(--accent-2);
    }
    input, select, textarea {
      width: 100%;
      min-width: 0;
      padding: 10px 11px;
      border: 1px solid #b9c2d0;
      border-radius: 6px;
      color: var(--ink);
      background: #fff;
      font: inherit;
      letter-spacing: 0;
    }
    textarea {
      min-height: 116px;
      resize: vertical;
      font-family: Consolas, monospace;
      font-size: 13px;
    }
    button {
      justify-self: start;
      min-height: 40px;
      padding: 0 14px;
      border: 0;
      border-radius: 6px;
      background: var(--accent);
      color: white;
      font-weight: 700;
      cursor: pointer;
    }
    button.secondary { background: var(--accent-2); }
    code {
      background: var(--code);
      padding: 2px 5px;
      border-radius: 4px;
      font-size: 13px;
    }
    pre {
      min-height: 320px;
      margin: 0;
      padding: 14px;
      overflow: auto;
      border: 1px solid var(--line);
      border-radius: 8px;
      background: #0f172a;
      color: #dbeafe;
      font-size: 13px;
      line-height: 1.45;
    }
    .status {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-bottom: 12px;
      color: var(--muted);
      font-size: 13px;
    }
    .status span {
      border: 1px solid var(--line);
      border-radius: 999px;
      padding: 5px 9px;
      background: #fff;
    }
    .error { color: var(--danger); }
    @media (max-width: 920px) {
      main { grid-template-columns: 1fr; }
    }
    @media (max-width: 640px) {
      .grid, .grid-3 { grid-template-columns: 1fr; }
      section { padding: 14px; }
      header h1 { font-size: 21px; }
    }
  </style>
</head>
<body>
  <header>
    <h1>Shopier Playground</h1>
    <p>Use local environment credentials to exercise checkout, PAT REST, webhook verification, and OSB parsing flows from the same server.</p>
  </header>
  <main>
    <div class="stack">
      <section>
        <h2>Legacy Checkout</h2>
        <form method="post" action="/checkout">
          <div class="grid-3">
            <label>Credential set
              <input name="credentialName" placeholder="default, primary, secondary">
            </label>
            <label>Amount
              <input name="amount" type="number" min="1" step="0.01" value="10">
            </label>
            <label>Currency
              <select name="currency">
                <option value="${Currency.TL}">TRY</option>
                <option value="${Currency.USD}">USD</option>
                <option value="${Currency.EUR}">EUR</option>
              </select>
            </label>
          </div>
          <label>Platform order id
            <input name="platformOrderId" value="${escapeHtml(defaultOrderId)}">
          </label>
          <div class="grid">
            <label>First name
              <input name="firstName" value="Test">
            </label>
            <label>Last name
              <input name="lastName" value="User">
            </label>
          </div>
          <div class="grid">
            <label>Email
              <input name="email" type="email" value="${escapeHtml(process.env.SHOPIER_PLAYGROUND_EMAIL || 'test@example.com')}">
            </label>
            <label>Phone
              <input name="phone" value="${escapeHtml(process.env.SHOPIER_PLAYGROUND_PHONE || '05000000000')}">
            </label>
          </div>
          <label>Product name
            <input name="productName" value="Shopier Playground Product">
          </label>
          <button type="submit">Create checkout</button>
        </form>
      </section>

      <section>
        <h2>Modern Payment Link</h2>
        <form data-json action="/api/payments/create-link">
          <div class="grid-3">
            <label>PAT set
              <input name="credentialName" placeholder="default, primary, secondary">
            </label>
            <label>Amount
              <input name="amount" type="number" min="1" step="0.01" value="10" required>
            </label>
            <label>Currency
              <select name="currency">
                <option value="TRY">TRY</option>
                <option value="USD">USD</option>
                <option value="EUR">EUR</option>
              </select>
            </label>
          </div>
          <label>Title
            <input name="title" value="Shopier Playground Payment" required>
          </label>
          <div class="grid">
            <label>Order id
              <input name="orderId" value="${escapeHtml(defaultOrderId)}">
            </label>
            <label>Shop slug
              <input name="shopSlug" placeholder="required only for fastPay" value="${escapeHtml(process.env.SHOPIER_SHOP_SLUG || '')}">
            </label>
          </div>
          <label>Image URL
            <input name="imageUrl" placeholder="https://example.com/cover.png" value="${escapeHtml(process.env.SHOPIER_PLAYGROUND_IMAGE_URL || '')}">
          </label>
          <label>Custom note
            <input name="customNote" placeholder="Optional buyer note placeholder">
          </label>
          <label>
            <span><input type="checkbox" name="fastPay" style="width:auto"> Return fastPay auto-submit HTML</span>
          </label>
          <button type="submit">Create payment link</button>
        </form>
      </section>

      <section>
        <h2>Orders</h2>
        <form data-json action="/api/orders/list">
          <div class="grid-3">
            <label>PAT set
              <input name="credentialName" placeholder="default, primary, secondary">
            </label>
            <label>Limit
              <input name="limit" type="number" min="1" max="50" value="10">
            </label>
            <label>Page
              <input name="page" type="number" min="1" value="1">
            </label>
          </div>
          <div class="grid">
            <label>Fulfillment
              <select name="fulfillmentStatus">
                <option value="">Any</option>
                <option value="fulfilled">fulfilled</option>
                <option value="unfulfilled">unfulfilled</option>
              </select>
            </label>
            <label>Refund type
              <select name="refundType">
                <option value="">Any</option>
                <option value="none">none</option>
                <option value="partial">partial</option>
                <option value="full">full</option>
              </select>
            </label>
          </div>
          <div class="grid">
            <label>Customer email
              <input name="customerEmail" type="email">
            </label>
            <label>Product id
              <input name="productId">
            </label>
          </div>
          <button type="submit">List orders</button>
        </form>
        <form data-json action="/api/orders/get">
          <div class="grid">
            <label>PAT set
              <input name="credentialName" placeholder="default, primary, secondary">
            </label>
            <label>Order id
              <input name="orderId" required>
            </label>
          </div>
          <button class="secondary" type="submit">Get order</button>
        </form>
      </section>

      <section>
        <h2>Refund</h2>
        <form data-json action="/api/refunds/create">
          <div class="grid-3">
            <label>PAT set
              <input name="credentialName" placeholder="default, primary, secondary">
            </label>
            <label>Order id
              <input name="orderId" required>
            </label>
            <label>Amount
              <input name="amount" placeholder="10.00" required>
            </label>
          </div>
          <label>Note
            <input name="note" placeholder="Customer requested refund">
          </label>
          <button type="submit">Create refund</button>
        </form>
      </section>

      <section>
        <h2>Webhook</h2>
        <form data-json action="/api/webhooks/verify">
          <div class="grid">
            <label>Webhook token
              <input name="webhookToken" placeholder="uses SHOPIER_WEBHOOK_TOKEN when blank">
            </label>
            <label>Event
              <select name="event">
                <option value="order.created">order.created</option>
                <option value="order.fulfilled">order.fulfilled</option>
                <option value="order.addressUpdated">order.addressUpdated</option>
                <option value="product.created">product.created</option>
                <option value="product.updated">product.updated</option>
                <option value="refund.requested">refund.requested</option>
                <option value="refund.updated">refund.updated</option>
              </select>
            </label>
          </div>
          <div class="grid">
            <label>Signature
              <input name="signature" required>
            </label>
            <label>Webhook id
              <input name="webhookId" placeholder="optional">
            </label>
          </div>
          <label>Raw body
            <textarea name="rawBody" required>${escapeHtml(sampleWebhookBody)}</textarea>
          </label>
          <button type="submit">Verify webhook</button>
        </form>
      </section>

      <section>
        <h2>OSB</h2>
        <form data-json action="/api/osb/verify">
          <div class="grid">
            <label>OSB set
              <input name="credentialName" placeholder="default, primary, secondary">
            </label>
            <label>Hash
              <input name="hash" required>
            </label>
          </div>
          <label>res
            <textarea name="res" required></textarea>
          </label>
          <button type="submit">Verify OSB</button>
        </form>
      </section>
    </div>
    <aside class="stack">
      <section>
        <h2>Environment</h2>
        <div class="status">
          ${envBadge('SHOPIER_API_KEY')}
          ${envBadge('SHOPIER_PAT')}
          ${envBadge('SHOPIER_WEBHOOK_TOKEN')}
          ${envBadge('SHOPIER_OSB_USERNAME')}
          ${envBadge('SHOPIER_SHOP_SLUG')}
        </div>
        <p>Named examples: <code>SHOPIER_CHECKOUT_PRIMARY_API_KEY</code>, <code>SHOPIER_PAT_PRIMARY</code>, <code>SHOPIER_OSB_PRIMARY_USERNAME</code>.</p>
      </section>
      <section>
        <h2>Result</h2>
        <pre id="result">Ready.</pre>
      </section>
    </aside>
  </main>
  <script>
    const result = document.getElementById('result');
    for (const form of document.querySelectorAll('form[data-json]')) {
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        result.textContent = 'Running...';
        const response = await fetch(form.action, {
          method: 'POST',
          body: new URLSearchParams(new FormData(form)),
        });
        const payload = await response.json();
        result.textContent = JSON.stringify(payload, null, 2);
      });
    }
  </script>
</body>
</html>`;
}

function renderError(error) {
  const message = error instanceof Error ? error.message : 'Unknown error';

  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Playground error</title></head>
<body>
  <h1>Playground error</h1>
  <pre>${escapeHtml(message)}</pre>
  <p><a href="/">Back</a></p>
</body>
</html>`;
}

function sendHtml(res, html, status = 200) {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' });
  res.end(html);
}

function sendJson(res, payload, status = 200) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload, null, 2));
}

async function readFormBody(req) {
  const chunks = [];

  for await (const chunk of req) {
    chunks.push(chunk);
  }

  const raw = Buffer.concat(chunks).toString('utf8');
  return Object.fromEntries(new URLSearchParams(raw).entries());
}

function loadEnvFile() {
  const envPath = resolve(process.cwd(), '.env');

  if (!existsSync(envPath)) {
    return;
  }

  const lines = readFileSync(envPath, 'utf8').split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();

    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }

    const separatorIndex = trimmed.indexOf('=');
    if (separatorIndex === -1) {
      continue;
    }

    const key = trimmed.slice(0, separatorIndex).trim();
    const value = trimmed.slice(separatorIndex + 1).trim();

    if (key && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

function optionalString(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function requiredString(value, name) {
  const resolved = optionalString(value);

  if (!resolved) {
    throw new Error(`${name} is required`);
  }

  return resolved;
}

function numberOrUndefined(value) {
  const resolved = optionalString(value);

  if (!resolved) {
    return undefined;
  }

  const parsed = Number(resolved);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function enumOrUndefined(value) {
  return optionalString(value);
}

function envBadge(name) {
  const enabled = Boolean(process.env[name]);
  return `<span>${name}: <strong class="${enabled ? '' : 'error'}">${enabled ? 'set' : 'missing'}</strong></span>`;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
