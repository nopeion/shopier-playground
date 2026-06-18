import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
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
const checkoutPageTtlMs = 10 * 60 * 1000;
const checkoutPages = new Map();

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

    if (req.method === 'GET' && url.pathname === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === 'GET' && url.pathname.startsWith('/payments/checkout/')) {
      sendStoredCheckoutPage(res, url.pathname.slice('/payments/checkout/'.length));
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
        const imageUrl = resolvePaymentImageUrl(optionalString(body.imageUrl));
        const directCheckout = body.directCheckout === 'on' || body.fastPay === 'on';
        const flow = new ShopierPaymentFlow({
          client: createApiClient(body),
          shopSlug: optionalString(body.shopSlug) ?? process.env.SHOPIER_SHOP_SLUG,
        });
        const payment = await flow.createPaymentLink({
          title: requiredString(body.title, 'title'),
          amount: requiredString(body.amount, 'amount'),
          currency: enumOrUndefined(body.currency) ?? 'TRY',
          imageUrl,
          customNote: optionalString(body.customNote),
          orderId: optionalString(body.orderId),
          fastPay: directCheckout,
        });

        return buildPaymentResponse(payment);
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

  return renderClassicCheckoutPage(checkout, platformOrderId);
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
    const details = typeof error?.toSafeJSON === 'function' ? error.toSafeJSON() : undefined;
    const apiMessage = details?.details?.body?.message;

    sendJson(res, {
      ok: false,
      error: typeof apiMessage === 'string' ? apiMessage : error instanceof Error ? error.message : 'Unknown error',
      details,
    }, 400);
  }
}

function buildPaymentResponse(payment) {
  const { checkoutHtml, fastPayHtml, paymentUrl, ...rest } = payment;
  const html = checkoutHtml ?? fastPayHtml;
  const response = {
    ...rest,
    productUrl: paymentUrl,
    paymentUrl,
  };

  if (!html) {
    return response;
  }

  return {
    ...response,
    checkoutUrl: storeCheckoutPage(html),
  };
}

function storeCheckoutPage(html) {
  cleanupCheckoutPages();
  const id = randomUUID();
  checkoutPages.set(id, {
    html,
    expiresAt: Date.now() + checkoutPageTtlMs,
  });
  return `/payments/checkout/${id}`;
}

function sendStoredCheckoutPage(res, id) {
  cleanupCheckoutPages();
  const stored = checkoutPages.get(id);

  if (!stored) {
    sendHtml(res, renderCheckoutExpiredPage(), 410);
    return;
  }

  sendHtml(res, stored.html);
}

function cleanupCheckoutPages() {
  const now = Date.now();

  for (const [id, page] of checkoutPages.entries()) {
    if (page.expiresAt <= now) {
      checkoutPages.delete(id);
    }
  }
}

function renderHomePage() {
  const defaultOrderId = `playground-${Date.now()}`;
  const sampleWebhookBody = JSON.stringify({ id: 'order-123', status: 'paid' }, null, 2);
  const defaultImageUrl = usableDefaultImageUrl() ?? '';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Shopier Playground</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #121016;
      --surface: #191720;
      --surface-2: #201d29;
      --surface-3: #272331;
      --ink: #f0edf7;
      --muted: #a9a1b7;
      --line: rgba(255, 255, 255, 0.08);
      --line-strong: rgba(255, 255, 255, 0.15);
      --accent: #8b5cf6;
      --accent-dark: #7c3aed;
      --amber: #f0c36a;
      --danger: #e96f86;
      --ok: #78d99a;
    }
    * { box-sizing: border-box; }
    html { background: var(--bg); }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--ink);
      font-family: "Segoe UI", Arial, sans-serif;
      font-size: 14px;
      letter-spacing: 0;
    }
    button, input, select, textarea { font: inherit; }
    button, a { -webkit-tap-highlight-color: transparent; }
    .app {
      min-height: 100vh;
      display: grid;
      grid-template-columns: 188px minmax(0, 1fr) minmax(320px, 390px);
      background: var(--bg);
    }
    .rail,
    .content,
    .result-rail {
      min-width: 0;
      background: var(--bg);
    }
    .rail {
      position: sticky;
      top: 0;
      height: 100vh;
      display: grid;
      grid-template-rows: auto auto 1fr auto;
      gap: 16px;
      padding: 18px 16px;
      border-right: 1px solid var(--line);
      overflow: auto;
    }
    .brand h1 {
      margin: 0;
      font-size: 20px;
      font-weight: 600;
      line-height: 1.12;
      letter-spacing: 0;
    }
    .brand p {
      margin: 6px 0 0;
      color: var(--muted);
      font-size: 13px;
    }
    .nav {
      display: grid;
      gap: 6px;
    }
    .tab-button,
    .top-link,
    .icon-button,
    .primary-button,
    .ghost-button {
      min-height: 40px;
      border-radius: 8px;
      font-weight: 500;
      cursor: pointer;
    }
    .tab-button {
      width: 100%;
      border: 1px solid transparent;
      padding: 0 12px;
      background: transparent;
      color: var(--muted);
      text-align: left;
    }
    .tab-button[aria-selected="true"] {
      border-color: rgba(139, 92, 246, 0.32);
      background: var(--surface-2);
      color: #e7ddff;
    }
    .keys {
      display: grid;
      align-content: start;
      gap: 10px;
      margin-top: 4px;
    }
    .keys h2,
    .result-head h2,
    .panel h2 {
      margin: 0;
      font-size: 16px;
      font-weight: 600;
      letter-spacing: 0;
    }
    .key-row {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 10px;
      align-items: center;
      padding: 8px 0;
      border-bottom: 1px solid var(--line);
    }
    .key-row:last-child { border-bottom: 0; }
    .key-name {
      min-width: 0;
      color: var(--ink);
      font-size: 13px;
      font-weight: 500;
    }
    .key-name code {
      display: block;
      margin-top: 3px;
      color: var(--muted);
      font-size: 11px;
      font-weight: 500;
      overflow-wrap: anywhere;
    }
    .state {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      color: var(--muted);
      font-size: 12px;
      font-weight: 500;
    }
    .state::before {
      content: "";
      width: 7px;
      height: 7px;
      border-radius: 999px;
      background: var(--danger);
    }
    .state.ready {
      color: var(--ok);
    }
    .state.ready::before {
      background: var(--ok);
    }
    .rail-actions {
      display: grid;
      gap: 8px;
    }
    .top-link {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      border: 1px solid var(--line);
      background: var(--surface);
      color: var(--ink);
      text-decoration: none;
      font-size: 13px;
    }
    .top-link:hover {
      border-color: var(--line-strong);
      background: var(--surface-2);
    }
    .content {
      padding: 20px;
      overflow: auto;
    }
    .tab-panel {
      display: none;
      gap: 14px;
    }
    .tab-panel.active {
      display: grid;
    }
    .split {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(300px, 0.62fr);
      gap: 14px;
      align-items: start;
    }
    .split.equal {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .stack {
      display: grid;
      gap: 14px;
    }
    .panel {
      min-width: 0;
      border: 1px solid var(--line);
      border-radius: 8px;
      background: var(--surface);
      padding: 16px;
    }
    .panel.subtle {
      background: var(--surface-2);
    }
    .panel-head {
      display: flex;
      align-items: start;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 18px;
    }
    .hint {
      margin: 6px 0 0;
      color: var(--muted);
      font-size: 13px;
      line-height: 1.5;
    }
    form {
      display: grid;
      gap: 12px;
    }
    .grid,
    .grid-3 {
      display: grid;
      gap: 12px;
    }
    .grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .grid-3 {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
    label,
    .check-row {
      display: grid;
      gap: 7px;
      color: var(--muted);
      font-size: 12px;
      font-weight: 500;
    }
    input,
    select,
    textarea {
      width: 100%;
      min-width: 0;
      border: 1px solid var(--line-strong);
      border-radius: 8px;
      background: #15121c;
      color: var(--ink);
      padding: 11px 12px;
      letter-spacing: 0;
    }
    input::placeholder,
    textarea::placeholder {
      color: #82788f;
      opacity: 1;
    }
    textarea {
      min-height: 150px;
      resize: vertical;
      font-family: Consolas, "SFMono-Regular", monospace;
      font-size: 13px;
      line-height: 1.45;
    }
    input:focus,
    select:focus,
    textarea:focus,
    button:focus-visible,
    a:focus-visible {
      outline: 3px solid rgba(124, 58, 237, 0.24);
      outline-offset: 2px;
    }
    .check-row {
      display: flex;
      align-items: center;
      gap: 9px;
      min-height: 38px;
      color: var(--ink);
    }
    .check-row input {
      width: auto;
      margin: 0;
      accent-color: var(--accent);
    }
    .toggle-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      min-height: 44px;
      color: var(--ink);
      font-size: 13px;
      font-weight: 500;
    }
    .toggle-row input {
      position: absolute;
      width: 1px;
      height: 1px;
      margin: 0;
      opacity: 0;
      pointer-events: none;
    }
    .switch {
      width: 42px;
      height: 24px;
      border: 1px solid var(--line-strong);
      border-radius: 999px;
      background: #15121c;
      padding: 2px;
      transition: background 160ms ease, border-color 160ms ease;
    }
    .switch::before {
      content: "";
      display: block;
      width: 18px;
      height: 18px;
      border-radius: 999px;
      background: #f7f3ff;
      transition: transform 160ms ease;
    }
    .toggle-row input:checked + .switch {
      border-color: var(--accent);
      background: var(--accent);
    }
    .toggle-row input:checked + .switch::before {
      transform: translateX(18px);
    }
    .primary-button,
    .ghost-button {
      justify-self: start;
      border: 1px solid transparent;
      padding: 0 14px;
    }
    .primary-button {
      background: var(--accent);
      color: #fff;
    }
    .primary-button:hover {
      background: var(--accent-dark);
    }
    .ghost-button {
      border-color: var(--line-strong);
      background: transparent;
      color: var(--ink);
    }
    .ghost-button:hover {
      background: var(--surface-3);
    }
    .notice {
      margin-bottom: 14px;
      border: 1px solid rgba(240, 195, 106, 0.24);
      border-radius: 8px;
      padding: 11px 12px;
      color: #f1cf86;
      background: rgba(240, 195, 106, 0.08);
      font-size: 13px;
      line-height: 1.45;
    }
    .result-rail {
      position: sticky;
      top: 0;
      height: 100vh;
      display: grid;
      grid-template-rows: auto auto 1fr;
      gap: 14px;
      padding: 18px;
      border-left: 1px solid var(--line);
      overflow: auto;
    }
    .result-head {
      display: flex;
      justify-content: space-between;
      align-items: start;
      gap: 12px;
    }
    .result-actions {
      display: none;
      flex-wrap: wrap;
      gap: 8px;
    }
    .result-actions.active {
      display: flex;
    }
    .result-link {
      min-height: 38px;
      display: inline-flex;
      align-items: center;
      border-radius: 8px;
      padding: 0 12px;
      background: var(--accent);
      color: #fff;
      text-decoration: none;
      font-size: 13px;
      font-weight: 500;
    }
    pre {
      min-height: 390px;
      margin: 0;
      border: 1px solid var(--line);
      border-radius: 8px;
      background: #15121c;
      color: #ded8ea;
      padding: 14px;
      overflow: auto;
      font-family: Consolas, "SFMono-Regular", monospace;
      font-size: 13px;
      line-height: 1.45;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    code {
      font-family: Consolas, "SFMono-Regular", monospace;
    }
    @media (max-width: 1120px) {
      .app {
        grid-template-columns: 178px minmax(0, 1fr);
      }
      .result-rail {
        position: static;
        grid-column: 1 / -1;
        height: auto;
        border-left: 0;
        border-top: 1px solid var(--line);
      }
      pre {
        min-height: 260px;
      }
    }
    @media (max-width: 780px) {
      .app {
        grid-template-columns: 1fr;
      }
      .rail {
        position: static;
        height: auto;
        grid-template-rows: auto auto auto auto;
        border-right: 0;
        border-bottom: 1px solid var(--line);
      }
      .nav {
        grid-template-columns: repeat(4, minmax(0, 1fr));
      }
      .tab-button {
        text-align: center;
        padding: 0 8px;
      }
      .content,
      .result-rail {
        padding: 14px;
      }
      .split,
      .split.equal,
      .grid,
      .grid-3 {
        grid-template-columns: 1fr;
      }
    }
    @media (max-width: 460px) {
      .nav {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
      .panel {
        padding: 14px;
      }
    }
  </style>
</head>
<body>
  <div class="app">
    <aside class="rail">
      <div class="brand">
        <h1>Shopier</h1>
        <p>Playground</p>
      </div>
      <nav class="nav" aria-label="Playground sections">
        <button class="tab-button" type="button" data-tab="payments" aria-selected="true">Payments</button>
        <button class="tab-button" type="button" data-tab="orders" aria-selected="false">Orders</button>
        <button class="tab-button" type="button" data-tab="webhook" aria-selected="false">Webhook</button>
        <button class="tab-button" type="button" data-tab="osb" aria-selected="false">OSB</button>
      </nav>
      <section class="keys" aria-label="Setup">
        <h2>Setup</h2>
        ${envRow('Payment key', 'SHOPIER_PAT')}
        ${envRow('Image', 'SHOPIER_PLAYGROUND_IMAGE_URL', Boolean(defaultImageUrl))}
        ${envRow('Classic key', 'SHOPIER_API_KEY')}
        ${envRow('Webhook token', 'SHOPIER_WEBHOOK_TOKEN')}
        ${envRow('OSB', 'SHOPIER_OSB_USERNAME')}
        ${envRow('Shop slug', 'SHOPIER_SHOP_SLUG')}
      </section>
      <div class="rail-actions">
        <a class="top-link" href="/health">Health</a>
        <a class="top-link" href="https://developer.shopier.com/" rel="noreferrer">Docs</a>
      </div>
    </aside>

    <main class="content">
      <div class="tab-panel active" data-panel="payments">
        <div class="stack">
          <section class="panel">
            <div class="panel-head">
              <div>
                <h2>Checkout</h2>
                <p class="hint">Create a checkout link.</p>
              </div>
            </div>
            <form data-json action="/api/payments/create-link">
              ${renderCredentialSelect('pat', 'Payment key')}
              <div class="grid">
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
                  <input name="shopSlug" placeholder="shop slug" value="${escapeHtml(process.env.SHOPIER_SHOP_SLUG || '')}" required>
                </label>
              </div>
              <label>Image URL
                <input name="imageUrl" placeholder="https://your-domain.com/product.png" value="${escapeHtml(defaultImageUrl)}" required>
              </label>
              <label>Note
                <input name="customNote" placeholder="Optional">
              </label>
              <label class="toggle-row">
                <span>Fast pay</span>
                <input type="checkbox" name="fastPay" checked>
                <span class="switch" aria-hidden="true"></span>
              </label>
              <button class="primary-button" type="submit">Create checkout</button>
            </form>
          </section>

          <section class="panel">
            <div class="panel-head">
              <div>
                <h2>Classic Checkout</h2>
                <p class="hint">Some accounts return 509.</p>
              </div>
            </div>
            <div class="notice">Try this if classic checkout fails.</div>
            <form method="post" action="/checkout">
              <div class="grid">
                ${renderCredentialSelect('checkout', 'Classic key')}
                <label>Amount
                  <input name="amount" type="number" min="1" step="0.01" value="10">
                </label>
              </div>
              <label>Currency
                <select name="currency">
                  <option value="${Currency.TL}">TRY</option>
                  <option value="${Currency.USD}">USD</option>
                  <option value="${Currency.EUR}">EUR</option>
                </select>
              </label>
              <label>Order id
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
              <label>Email
                <input name="email" type="email" value="${escapeHtml(process.env.SHOPIER_PLAYGROUND_EMAIL || 'test@example.com')}">
              </label>
              <label>Phone
                <input name="phone" value="${escapeHtml(process.env.SHOPIER_PLAYGROUND_PHONE || '05000000000')}">
              </label>
              <label>Product name
                <input name="productName" value="Shopier Playground Product">
              </label>
              <button class="ghost-button" type="submit">Continue</button>
            </form>
          </section>
        </div>
      </div>

      <div class="tab-panel" data-panel="orders">
        <div class="split equal">
          <section class="panel">
            <div class="panel-head">
              <div>
                <h2>Orders</h2>
                <p class="hint">Find recent orders.</p>
              </div>
            </div>
            <form data-json action="/api/orders/list">
              <div class="grid-3">
                ${renderCredentialSelect('pat', 'Payment key')}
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
                    <option value="fulfilled">Fulfilled</option>
                    <option value="unfulfilled">Unfulfilled</option>
                  </select>
                </label>
                <label>Refund
                  <select name="refundType">
                    <option value="">Any</option>
                    <option value="none">None</option>
                    <option value="partial">Partial</option>
                    <option value="full">Full</option>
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
              <button class="primary-button" type="submit">List orders</button>
            </form>
          </section>

          <div class="stack">
            <section class="panel">
              <div class="panel-head">
                <div>
                  <h2>Order Detail</h2>
                  <p class="hint">Open one order.</p>
                </div>
              </div>
              <form data-json action="/api/orders/get">
                ${renderCredentialSelect('pat', 'Payment key')}
                <label>Order id
                  <input name="orderId" required>
                </label>
                <button class="primary-button" type="submit">Get order</button>
              </form>
            </section>

            <section class="panel">
              <div class="panel-head">
                <div>
                  <h2>Refund</h2>
                  <p class="hint">Create a refund.</p>
                </div>
              </div>
              <form data-json action="/api/refunds/create">
                ${renderCredentialSelect('pat', 'Payment key')}
                <label>Order id
                  <input name="orderId" required>
                </label>
                <label>Amount
                  <input name="amount" placeholder="10.00" required>
                </label>
                <label>Note
                  <input name="note" placeholder="Optional">
                </label>
                <button class="primary-button" type="submit">Create refund</button>
              </form>
            </section>
          </div>
        </div>
      </div>

      <div class="tab-panel" data-panel="webhook">
        <section class="panel">
          <div class="panel-head">
            <div>
              <h2>Webhook</h2>
              <p class="hint">Paste a Shopier request to verify it.</p>
            </div>
          </div>
          <div class="notice">Use the token from your Shopier app webhook settings. Then paste the request signature and body here.</div>
          <form data-json action="/api/webhooks/verify">
            <div class="grid">
              <label>Webhook token
                <input name="webhookToken" placeholder="optional if saved">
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
                <input name="signature" placeholder="signature header" required>
              </label>
              <label>Webhook id
                <input name="webhookId" placeholder="Optional">
              </label>
            </div>
            <label>Raw body
              <textarea name="rawBody" required>${escapeHtml(sampleWebhookBody)}</textarea>
            </label>
            <button class="primary-button" type="submit">Verify webhook</button>
          </form>
        </section>
      </div>

      <div class="tab-panel" data-panel="osb">
        <section class="panel">
          <div class="panel-head">
            <div>
              <h2>OSB</h2>
              <p class="hint">Verify response.</p>
            </div>
          </div>
          <form data-json action="/api/osb/verify">
            <div class="grid">
              ${renderCredentialSelect('osb', 'OSB key')}
              <label>Hash
                <input name="hash" required>
              </label>
            </div>
            <label>res
              <textarea name="res" required></textarea>
            </label>
            <button class="primary-button" type="submit">Verify OSB</button>
          </form>
        </section>
      </div>
    </main>

    <aside class="result-rail">
      <div class="result-head">
        <div>
          <h2>Result</h2>
        </div>
      </div>
      <div class="result-actions" id="resultActions">
        <a class="result-link" id="resultLink" href="#" rel="noreferrer">Open checkout</a>
      </div>
      <pre id="result">No result yet.</pre>
    </aside>
  </div>
  <script>
    const result = document.getElementById('result');
    const resultActions = document.getElementById('resultActions');
    const resultLink = document.getElementById('resultLink');
    const tabs = Array.from(document.querySelectorAll('[data-tab]'));
    const panels = Array.from(document.querySelectorAll('[data-panel]'));

    for (const tab of tabs) {
      tab.addEventListener('click', () => {
        for (const current of tabs) {
          current.setAttribute('aria-selected', String(current === tab));
        }
        for (const panel of panels) {
          panel.classList.toggle('active', panel.dataset.panel === tab.dataset.tab);
        }
      });
    }

    for (const form of document.querySelectorAll('form[data-json]')) {
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        result.textContent = 'Running...';
        resultActions.classList.remove('active');
        const response = await fetch(form.action, {
          method: 'POST',
          body: new URLSearchParams(new FormData(form)),
        });
        const payload = await response.json();
        result.textContent = JSON.stringify(payload, null, 2);
        const checkoutUrl = payload && payload.data && payload.data.checkoutUrl;
        const productUrl = payload && payload.data && (payload.data.productUrl || payload.data.paymentUrl);
        if (typeof checkoutUrl === 'string' && checkoutUrl.length > 0) {
          resultLink.href = checkoutUrl;
          resultLink.textContent = 'Open checkout';
          resultActions.classList.add('active');
        } else if (typeof productUrl === 'string' && productUrl.length > 0) {
          resultLink.href = productUrl;
          resultLink.textContent = 'Open product';
          resultActions.classList.add('active');
        }
      });
    }
  </script>
</body>
</html>`;
}

function renderClassicCheckoutPage(checkout, platformOrderId) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Classic Checkout</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #121016;
      --surface: #191720;
      --surface-2: #201d29;
      --ink: #f0edf7;
      --muted: #a9a1b7;
      --line: rgba(255, 255, 255, 0.08);
      --line-strong: rgba(255, 255, 255, 0.15);
      --accent: #8b5cf6;
      --accent-dark: #6d28d9;
      --amber: #f0c36a;
    }
    * { box-sizing: border-box; }
    body {
      min-height: 100vh;
      margin: 0;
      display: grid;
      place-items: center;
      padding: 24px;
      background: var(--bg);
      color: var(--ink);
      font-family: "Segoe UI", Arial, sans-serif;
      letter-spacing: 0;
    }
    main {
      width: min(520px, 100%);
      border: 1px solid var(--line);
      border-radius: 8px;
      background: var(--surface);
      padding: 20px;
    }
    h1 {
      margin: 0;
      font-size: 22px;
      letter-spacing: 0;
    }
    p {
      margin: 8px 0 0;
      color: var(--muted);
      line-height: 1.5;
    }
    .notice {
      margin: 18px 0;
      border: 1px solid rgba(240, 195, 106, 0.24);
      padding: 10px 12px;
      background: rgba(240, 195, 106, 0.08);
      color: #f1cf86;
      border-radius: 6px;
      font-size: 13px;
      line-height: 1.45;
    }
    .meta {
      display: grid;
      gap: 6px;
      margin: 18px 0;
      padding: 12px;
      border: 1px solid var(--line);
      border-radius: 8px;
      background: var(--surface-2);
      font-size: 13px;
    }
    code {
      overflow-wrap: anywhere;
      color: #ded8ea;
    }
    .actions {
      display: flex;
      gap: 10px;
      flex-wrap: wrap;
      margin-top: 18px;
    }
    button, a {
      min-height: 40px;
      display: inline-flex;
      align-items: center;
      border-radius: 6px;
      padding: 0 14px;
      font-weight: 500;
      text-decoration: none;
      font-size: 14px;
    }
    button {
      border: 0;
      background: var(--accent);
      color: #fff;
      cursor: pointer;
    }
    button:hover { background: var(--accent-dark); }
    a {
      border: 1px solid var(--line-strong);
      color: var(--ink);
      background: transparent;
    }
    a:hover { background: var(--surface-2); }
  </style>
</head>
<body>
  <main>
    <h1>Classic Checkout</h1>
    <p>Continue only if this checkout works for your account.</p>
    <div class="notice">If Shopier returns 509, create a payment link instead.</div>
    <div class="meta">
      <span>Order id: <code>${escapeHtml(platformOrderId)}</code></span>
      <span>Destination: <code>${escapeHtml(checkout.actionUrl)}</code></span>
    </div>
    <form method="post" action="${escapeHtml(checkout.actionUrl)}">
      ${checkout.hiddenInputs}
      <div class="actions">
        <button type="submit">Open checkout</button>
        <a href="/">Back</a>
      </div>
    </form>
  </main>
</body>
</html>`;
}

function renderCheckoutExpiredPage() {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Checkout expired</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #121016;
      --surface: #191720;
      --surface-2: #201d29;
      --ink: #f0edf7;
      --muted: #a9a1b7;
      --line: rgba(255, 255, 255, 0.08);
      --line-strong: rgba(255, 255, 255, 0.15);
      --accent: #8b5cf6;
    }
    * { box-sizing: border-box; }
    body {
      min-height: 100vh;
      margin: 0;
      display: grid;
      place-items: center;
      padding: 24px;
      background: var(--bg);
      color: var(--ink);
      font-family: "Segoe UI", Arial, sans-serif;
      letter-spacing: 0;
    }
    main {
      width: min(420px, 100%);
      border: 1px solid var(--line);
      border-radius: 8px;
      background: var(--surface);
      padding: 20px;
    }
    h1 {
      margin: 0;
      font-size: 22px;
      font-weight: 600;
      letter-spacing: 0;
    }
    p {
      margin: 8px 0 18px;
      color: var(--muted);
      line-height: 1.5;
    }
    a {
      min-height: 40px;
      display: inline-flex;
      align-items: center;
      border: 1px solid var(--line-strong);
      border-radius: 8px;
      padding: 0 14px;
      color: var(--ink);
      text-decoration: none;
      font-weight: 500;
    }
    a:hover { background: var(--surface-2); }
  </style>
</head>
<body>
  <main>
    <h1>Checkout expired</h1>
    <p>Create a new checkout.</p>
    <a href="/">Back</a>
  </main>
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

function resolvePaymentImageUrl(formValue) {
  const value = optionalString(formValue) ?? usableDefaultImageUrl();

  if (!value) {
    throw new Error('Image URL is required. Use a public product image URL.');
  }

  const parsed = parsePublicImageUrl(value);

  if (isPlaceholderImageUrl(parsed)) {
    throw new Error('Replace the sample Image URL with a real product image.');
  }

  if (isLocalImageUrl(parsed)) {
    throw new Error('Image URL must be public.');
  }

  return parsed.href;
}

function usableDefaultImageUrl() {
  const value = optionalString(process.env.SHOPIER_PLAYGROUND_IMAGE_URL);

  if (!value) {
    return undefined;
  }

  try {
    const parsed = parsePublicImageUrl(value);
    return isPlaceholderImageUrl(parsed) || isLocalImageUrl(parsed) ? undefined : parsed.href;
  } catch {
    return undefined;
  }
}

function parsePublicImageUrl(value) {
  let parsed;

  try {
    parsed = new URL(value);
  } catch {
    throw new Error('Image URL is invalid.');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Image URL must start with http or https.');
  }

  return parsed;
}

function isPlaceholderImageUrl(url) {
  const host = url.hostname.toLowerCase();
  return host === 'example.com' || host.endsWith('.example.com');
}

function isLocalImageUrl(url) {
  const host = url.hostname.toLowerCase();
  return host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
    host.startsWith('169.254.') ||
    host.endsWith('.local');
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

function renderCredentialSelect(type, label) {
  const choices = credentialChoices(type);

  if (!choices.hasNamed) {
    return '';
  }

  const options = choices.options.map((option) => {
    const selected = option.selected ? ' selected' : '';
    return `<option value="${escapeHtml(option.value)}"${selected}>${escapeHtml(option.label)}</option>`;
  }).join('');

  return `<label>${escapeHtml(label)}
    <select name="credentialName">${options}</select>
  </label>`;
}

function credentialChoices(type) {
  const named = namedCredentialValues(type);
  const options = [];

  if (hasDefaultCredential(type)) {
    options.push({ value: '', label: 'Default' });
  }

  for (const value of named) {
    options.push({
      value,
      label: titleCredentialName(value),
      selected: options.length === 0,
    });
  }

  return {
    hasNamed: named.length > 0,
    options,
  };
}

function namedCredentialValues(type) {
  if (type === 'pat') {
    return namedPatCredentialValues();
  }

  if (type === 'checkout') {
    return namedPairCredentialValues([
      [/^SHOPIER_CHECKOUT_(.+)_API_KEY$/, 'key'],
      [/^SHOPIER_(?!CHECKOUT_)(.+)_API_KEY$/, 'key'],
      [/^SHOPIER_CHECKOUT_(.+)_API_SECRET$/, 'secret'],
      [/^SHOPIER_(?!CHECKOUT_)(.+)_API_SECRET$/, 'secret'],
    ], ['key', 'secret']);
  }

  if (type === 'osb') {
    return namedPairCredentialValues([
      [/^SHOPIER_OSB_(.+)_USERNAME$/, 'username'],
      [/^SHOPIER_OSB_(.+)_PASSWORD$/, 'password'],
    ], ['username', 'password']);
  }

  return [];
}

function namedPatCredentialValues() {
  const names = new Set();

  for (const [envName, value] of Object.entries(process.env)) {
    if (!optionalString(value)) {
      continue;
    }

    for (const pattern of [
      /^SHOPIER_PAT_(.+)$/,
      /^SHOPIER_(.+)_PAT$/,
      /^SHOPIER_(.+)_PERSONAL_ACCESS_TOKEN$/,
    ]) {
      const match = envName.match(pattern);

      if (match) {
        names.add(credentialValueFromEnvName(match[1]));
      }
    }
  }

  return sortCredentialValues(names);
}

function namedPairCredentialValues(patterns, requiredFields) {
  const fieldsByName = new Map();

  for (const [envName, value] of Object.entries(process.env)) {
    if (!optionalString(value)) {
      continue;
    }

    for (const [pattern, field] of patterns) {
      const match = envName.match(pattern);

      if (!match) {
        continue;
      }

      const name = credentialValueFromEnvName(match[1]);
      const fields = fieldsByName.get(name) ?? new Set();
      fields.add(field);
      fieldsByName.set(name, fields);
    }
  }

  const names = new Set();

  for (const [name, fields] of fieldsByName.entries()) {
    if (requiredFields.every((field) => fields.has(field))) {
      names.add(name);
    }
  }

  return sortCredentialValues(names);
}

function hasDefaultCredential(type) {
  if (type === 'pat') {
    return Boolean(
      optionalString(process.env.SHOPIER_PAT) ||
      optionalString(process.env.SHOPIER_PERSONAL_ACCESS_TOKEN) ||
      optionalString(process.env.SHOPIER_ACCESS_TOKEN)
    );
  }

  if (type === 'checkout') {
    return Boolean(optionalString(process.env.SHOPIER_API_KEY) && optionalString(process.env.SHOPIER_API_SECRET));
  }

  if (type === 'osb') {
    return Boolean(optionalString(process.env.SHOPIER_OSB_USERNAME) && optionalString(process.env.SHOPIER_OSB_PASSWORD));
  }

  return false;
}

function sortCredentialValues(names) {
  return Array.from(names).sort((left, right) => {
    const rankDiff = credentialRank(left) - credentialRank(right);
    return rankDiff || left.localeCompare(right);
  });
}

function credentialRank(value) {
  if (value === 'primary') {
    return 0;
  }

  if (value === 'secondary') {
    return 1;
  }

  return 2;
}

function credentialValueFromEnvName(value) {
  return value.toLowerCase().replace(/_+/g, '-');
}

function titleCredentialName(value) {
  return value
    .split(/[-_]+/g)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function envRow(label, name, ready = Boolean(process.env[name])) {
  const enabled = Boolean(ready);
  return `<div class="key-row">
    <span class="key-name">${escapeHtml(label)}<code>${escapeHtml(name)}</code></span>
    <span class="state ${enabled ? 'ready' : ''}">${enabled ? 'Set' : 'Missing'}</span>
  </div>`;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
