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

    if (req.method === 'GET' && url.pathname === '/favicon.ico') {
      res.writeHead(204);
      res.end();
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
      --bg: #f4f6f8;
      --surface: #ffffff;
      --surface-soft: #f9fafb;
      --ink: #17202a;
      --muted: #5c6675;
      --line: #d8dde6;
      --line-strong: #bcc5d1;
      --accent: #116d62;
      --accent-dark: #0d514a;
      --warning: #8a4b10;
      --danger: #a5271d;
      --ok: #13835f;
      --code: #eef1f5;
      --shadow: 0 10px 30px rgba(23, 32, 42, 0.08);
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif;
      color: var(--ink);
      background: var(--bg);
    }
    button, input, select, textarea { font: inherit; }
    a { color: var(--accent-dark); }
    .topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      padding: 18px clamp(16px, 4vw, 40px);
      border-bottom: 1px solid var(--line);
      background: var(--surface);
      position: sticky;
      top: 0;
      z-index: 10;
    }
    .brand {
      min-width: 0;
    }
    .brand h1 {
      margin: 0;
      font-size: 24px;
      line-height: 1.2;
      letter-spacing: 0;
    }
    .brand p {
      margin: 5px 0 0;
      color: var(--muted);
      font-size: 14px;
    }
    .top-actions {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
    }
    .top-link {
      min-height: 36px;
      display: inline-flex;
      align-items: center;
      border: 1px solid var(--line-strong);
      border-radius: 6px;
      padding: 0 12px;
      color: var(--ink);
      background: #fff;
      text-decoration: none;
      font-weight: 700;
      font-size: 13px;
    }
    .shell {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(320px, 430px);
      gap: 20px;
      width: min(1280px, 100%);
      padding: 20px clamp(14px, 3vw, 30px) 30px;
      margin: 0 auto;
    }
    .workspace {
      min-width: 0;
      display: grid;
      gap: 14px;
    }
    .tabs {
      display: flex;
      gap: 6px;
      overflow-x: auto;
      padding: 4px;
      border: 1px solid var(--line);
      border-radius: 8px;
      background: var(--surface);
    }
    .tab-button {
      min-height: 38px;
      padding: 0 13px;
      border: 0;
      border-radius: 6px;
      background: transparent;
      color: var(--muted);
      font-weight: 800;
      cursor: pointer;
      white-space: nowrap;
    }
    .tab-button[aria-selected="true"] {
      background: var(--accent);
      color: #fff;
    }
    .tab-panel {
      display: none;
      gap: 14px;
    }
    .tab-panel.active {
      display: grid;
    }
    .section-grid {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(300px, 0.65fr);
      gap: 14px;
      align-items: start;
    }
    .section-grid.equal {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    section, .panel {
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: 8px;
      padding: 18px;
    }
    .panel.soft {
      background: var(--surface-soft);
    }
    .stack { display: grid; gap: 14px; }
    .panel-head {
      display: flex;
      justify-content: space-between;
      align-items: start;
      gap: 12px;
      margin-bottom: 14px;
    }
    h2 {
      margin: 0;
      font-size: 17px;
      letter-spacing: 0;
    }
    .hint {
      margin: 6px 0 0;
      color: var(--muted);
      font-size: 13px;
      line-height: 1.45;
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
    label, .check-row {
      display: grid;
      gap: 6px;
      font-size: 13px;
      font-weight: 700;
      color: #344153;
    }
    .check-row {
      display: flex;
      align-items: center;
      gap: 8px;
      min-height: 40px;
      padding: 9px 0;
      color: var(--ink);
    }
    .check-row input {
      width: auto;
      margin: 0;
    }
    input, select, textarea {
      width: 100%;
      min-width: 0;
      padding: 10px 11px;
      border: 1px solid var(--line-strong);
      border-radius: 6px;
      color: var(--ink);
      background: #fff;
      letter-spacing: 0;
    }
    input:focus, select:focus, textarea:focus, button:focus-visible, a:focus-visible {
      outline: 3px solid rgba(17, 109, 98, 0.2);
      outline-offset: 2px;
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
    button:hover { background: var(--accent-dark); }
    button.secondary {
      border: 1px solid var(--line-strong);
      background: #fff;
      color: var(--ink);
    }
    button.secondary:hover {
      border-color: var(--ink);
      background: #f8fafc;
    }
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
      background: #111827;
      color: #e5edf7;
      font-size: 13px;
      line-height: 1.45;
    }
    .rail {
      position: sticky;
      top: 90px;
      align-self: start;
    }
    .credential-list {
      display: grid;
      gap: 8px;
      margin: 0;
    }
    .credential-row {
      display: grid;
      grid-template-columns: 1fr auto;
      align-items: center;
      gap: 12px;
      min-height: 40px;
      padding: 9px 0;
      border-bottom: 1px solid var(--line);
    }
    .credential-row:last-child { border-bottom: 0; }
    .credential-name {
      min-width: 0;
      color: var(--ink);
      font-size: 13px;
      font-weight: 800;
    }
    .credential-key {
      display: block;
      margin-top: 2px;
      color: var(--muted);
      font-size: 12px;
      font-weight: 600;
      overflow-wrap: anywhere;
    }
    .state {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      color: var(--muted);
      font-size: 13px;
      font-weight: 800;
    }
    .state::before {
      content: "";
      width: 8px;
      height: 8px;
      border-radius: 999px;
      background: var(--danger);
    }
    .state.ready { color: var(--ok); }
    .state.ready::before { background: var(--ok); }
    .result-actions {
      display: none;
      gap: 8px;
      margin-bottom: 12px;
    }
    .result-actions.active { display: flex; flex-wrap: wrap; }
    .result-link {
      min-height: 36px;
      display: inline-flex;
      align-items: center;
      border-radius: 6px;
      padding: 0 12px;
      background: var(--accent);
      color: #fff;
      text-decoration: none;
      font-weight: 800;
      font-size: 13px;
    }
    .notice {
      border-left: 4px solid var(--warning);
      padding: 10px 12px;
      background: #fff8ed;
      color: #59320b;
      border-radius: 6px;
      font-size: 13px;
      line-height: 1.45;
    }
    .compact-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: center;
    }
    .sr-only {
      position: absolute;
      width: 1px;
      height: 1px;
      padding: 0;
      margin: -1px;
      overflow: hidden;
      clip: rect(0, 0, 0, 0);
      white-space: nowrap;
      border: 0;
    }
    @media (max-width: 920px) {
      .shell, .section-grid, .section-grid.equal { grid-template-columns: 1fr; }
      .rail { position: static; }
    }
    @media (max-width: 640px) {
      .grid, .grid-3 { grid-template-columns: 1fr; }
      section { padding: 14px; }
      .topbar { align-items: flex-start; flex-direction: column; }
      .brand h1 { font-size: 21px; }
      .top-actions { width: 100%; }
      .top-link { flex: 1; justify-content: center; }
    }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="brand">
      <h1>Shopier Playground</h1>
      <p>Create a payment link, check orders, and verify callbacks.</p>
    </div>
    <nav class="top-actions" aria-label="Quick links">
      <a class="top-link" href="/health">Health</a>
      <a class="top-link" href="https://developer.shopier.com/" rel="noreferrer">Docs</a>
    </nav>
  </header>
  <main class="shell">
    <div class="workspace">
      <nav class="tabs" aria-label="Playground sections">
        <button class="tab-button" type="button" data-tab="payments" aria-selected="true">Payments</button>
        <button class="tab-button" type="button" data-tab="orders" aria-selected="false">Orders</button>
        <button class="tab-button" type="button" data-tab="webhook" aria-selected="false">Webhook</button>
        <button class="tab-button" type="button" data-tab="osb" aria-selected="false">OSB</button>
      </nav>

      <div class="tab-panel active" data-panel="payments">
        <div class="section-grid">
          <section>
            <div class="panel-head">
              <div>
                <h2>Payment Link</h2>
                <p class="hint">Create a checkout URL for a test order.</p>
              </div>
            </div>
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
                  <input name="shopSlug" placeholder="only for fast pay" value="${escapeHtml(process.env.SHOPIER_SHOP_SLUG || '')}">
                </label>
              </div>
              <label>Image URL
                <input name="imageUrl" placeholder="https://example.com/product.png" value="${escapeHtml(process.env.SHOPIER_PLAYGROUND_IMAGE_URL || '')}">
              </label>
              <label>Note
                <input name="customNote" placeholder="Optional">
              </label>
              <label class="check-row">
                <input type="checkbox" name="fastPay">
                Fast pay HTML
              </label>
              <button type="submit">Create payment link</button>
            </form>
          </section>

          <section class="panel soft">
            <div class="panel-head">
              <div>
                <h2>Classic Checkout</h2>
                <p class="hint">Use only when your account still accepts this checkout.</p>
              </div>
            </div>
            <div class="notice">If Shopier returns 509, use Payment Link.</div>
            <form method="post" action="/checkout">
              <div class="grid">
                <label>API key set
                  <input name="credentialName" placeholder="default, primary, secondary">
                </label>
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
              <button class="secondary" type="submit">Continue</button>
            </form>
          </section>
        </div>
      </div>

      <div class="tab-panel" data-panel="orders">
        <div class="section-grid equal">
          <section>
            <div class="panel-head">
              <div>
                <h2>Orders</h2>
                <p class="hint">Find recent orders or narrow the list.</p>
              </div>
            </div>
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
              <button type="submit">List orders</button>
            </form>
          </section>

          <div class="stack">
            <section>
              <div class="panel-head">
                <div>
                  <h2>Order Detail</h2>
                  <p class="hint">Open one order by id.</p>
                </div>
              </div>
              <form data-json action="/api/orders/get">
                <label>PAT set
                  <input name="credentialName" placeholder="default, primary, secondary">
                </label>
                <label>Order id
                  <input name="orderId" required>
                </label>
                <button type="submit">Get order</button>
              </form>
            </section>

            <section>
              <div class="panel-head">
                <div>
                  <h2>Refund</h2>
                  <p class="hint">Create a refund request.</p>
                </div>
              </div>
              <form data-json action="/api/refunds/create">
                <label>PAT set
                  <input name="credentialName" placeholder="default, primary, secondary">
                </label>
                <label>Order id
                  <input name="orderId" required>
                </label>
                <label>Amount
                  <input name="amount" placeholder="10.00" required>
                </label>
                <label>Note
                  <input name="note" placeholder="Optional">
                </label>
                <button type="submit">Create refund</button>
              </form>
            </section>
          </div>
        </div>
      </div>

      <div class="tab-panel" data-panel="webhook">
        <section>
          <div class="panel-head">
            <div>
              <h2>Webhook</h2>
              <p class="hint">Verify a signed payload.</p>
            </div>
          </div>
          <form data-json action="/api/webhooks/verify">
            <div class="grid">
              <label>Webhook token
                <input name="webhookToken" placeholder="uses saved token when blank">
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
                <input name="webhookId" placeholder="Optional">
              </label>
            </div>
            <label>Raw body
              <textarea name="rawBody" required>${escapeHtml(sampleWebhookBody)}</textarea>
            </label>
            <button type="submit">Verify webhook</button>
          </form>
        </section>
      </div>

      <div class="tab-panel" data-panel="osb">
        <section>
          <div class="panel-head">
            <div>
              <h2>OSB</h2>
              <p class="hint">Check an OSB response.</p>
            </div>
          </div>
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
    </div>

    <aside class="rail stack">
      <section>
        <div class="panel-head">
          <div>
            <h2>Credentials</h2>
            <p class="hint">Blank fields use saved values.</p>
          </div>
        </div>
        <div class="credential-list">
          ${envRow('Payment link', 'SHOPIER_PAT')}
          ${envRow('Classic checkout', 'SHOPIER_API_KEY')}
          ${envRow('Webhook', 'SHOPIER_WEBHOOK_TOKEN')}
          ${envRow('OSB', 'SHOPIER_OSB_USERNAME')}
          ${envRow('Fast pay', 'SHOPIER_SHOP_SLUG')}
        </div>
      </section>
      <section>
        <div class="panel-head">
          <div>
            <h2>Result</h2>
            <p class="hint">Responses appear here.</p>
          </div>
        </div>
        <div class="result-actions" id="resultActions">
          <a class="result-link" id="resultLink" href="#" target="_blank" rel="noreferrer">Open payment link</a>
        </div>
        <pre id="result">Ready.</pre>
      </section>
    </aside>
  </main>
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
        const paymentUrl = payload && payload.data && payload.data.paymentUrl;
        if (typeof paymentUrl === 'string' && paymentUrl.length > 0) {
          resultLink.href = paymentUrl;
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
      color-scheme: light;
      --bg: #f4f6f8;
      --surface: #fff;
      --ink: #17202a;
      --muted: #5c6675;
      --line: #d8dde6;
      --accent: #116d62;
      --accent-dark: #0d514a;
      --warning: #8a4b10;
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
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif;
    }
    main {
      width: min(520px, 100%);
      border: 1px solid var(--line);
      border-radius: 8px;
      background: var(--surface);
      padding: 22px;
      box-shadow: 0 10px 30px rgba(23, 32, 42, 0.08);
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
      border-left: 4px solid var(--warning);
      padding: 10px 12px;
      background: #fff8ed;
      color: #59320b;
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
      background: #f9fafb;
      font-size: 13px;
    }
    code {
      overflow-wrap: anywhere;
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
      font-weight: 800;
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
      border: 1px solid var(--line);
      color: var(--ink);
      background: #fff;
    }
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

function envRow(label, name) {
  const enabled = Boolean(process.env[name]);
  return `<div class="credential-row">
    <span class="credential-name">${escapeHtml(label)}<span class="credential-key">${escapeHtml(name)}</span></span>
    <span class="state ${enabled ? 'ready' : ''}">${enabled ? 'Ready' : 'Missing'}</span>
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
