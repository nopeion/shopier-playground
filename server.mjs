import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { Shopier, Currency, ProductType, SignatureValidationError } from '@nopeion/shopier';

loadEnvFile();

const port = Number(process.env.PORT || 3000);

const server = createServer(async (req, res) => {
  try {
    if (req.method === 'GET' && req.url === '/') {
      sendHtml(res, renderHomePage());
      return;
    }

    if (req.method === 'GET' && req.url === '/health') {
      sendJson(res, { ok: true });
      return;
    }

    if (req.method === 'POST' && req.url === '/checkout') {
      const body = await readFormBody(req);
      sendHtml(res, createCheckout(body));
      return;
    }

    if (req.method === 'POST' && req.url === '/callback') {
      const body = await readFormBody(req);
      sendJson(res, verifyCallback(body));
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
  console.log(`Shopier checkout playground: http://localhost:${port}`);
});

function createCheckout(body) {
  const shopier = createShopier();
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

function verifyCallback(body) {
  const shopier = createShopier();
  const result = shopier.verifyCallback(body);

  return {
    ok: result.success,
    status: result.status,
    platformOrderId: result.platformOrderId,
    paymentId: result.paymentId,
    raw: result.raw,
  };
}

function createShopier() {
  if (!process.env.SHOPIER_API_KEY || !process.env.SHOPIER_API_SECRET) {
    throw new Error('SHOPIER_API_KEY and SHOPIER_API_SECRET are required. Copy .env.example to .env and fill them.');
  }

  return new Shopier({
    apiKey: process.env.SHOPIER_API_KEY,
    apiSecret: process.env.SHOPIER_API_SECRET,
  });
}

function renderHomePage() {
  const defaultOrderId = `playground-${Date.now()}`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Shopier Checkout Playground</title>
  <style>
    body { font-family: Arial, sans-serif; margin: 32px; color: #1f2937; background: #f8fafc; }
    main { max-width: 760px; margin: 0 auto; background: white; border: 1px solid #d8dee8; border-radius: 8px; padding: 24px; }
    label { display: block; font-weight: 700; margin: 14px 0 6px; }
    input, select { width: 100%; box-sizing: border-box; padding: 10px 12px; border: 1px solid #b8c1d1; border-radius: 6px; font-size: 16px; }
    button { margin-top: 18px; padding: 11px 16px; border: 0; border-radius: 6px; background: #0f766e; color: white; font-weight: 700; cursor: pointer; }
    code { background: #eef2f7; padding: 2px 5px; border-radius: 4px; }
    .hint { color: #5b6678; line-height: 1.5; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
    @media (max-width: 680px) { .grid { grid-template-columns: 1fr; } body { margin: 12px; } }
  </style>
</head>
<body>
  <main>
    <h1>Shopier Checkout Playground</h1>
    <p class="hint">This app creates a real server-side checkout form using the local <code>@nopeion/shopier</code> build.</p>
    <form method="post" action="/checkout">
      <div class="grid">
        <div>
          <label for="amount">Amount</label>
          <input id="amount" name="amount" type="number" min="1" step="0.01" value="10">
        </div>
        <div>
          <label for="currency">Currency</label>
          <select id="currency" name="currency">
            <option value="${Currency.TL}">TL</option>
            <option value="${Currency.USD}">USD</option>
            <option value="${Currency.EUR}">EUR</option>
          </select>
        </div>
      </div>
      <label for="platformOrderId">Platform order id</label>
      <input id="platformOrderId" name="platformOrderId" value="${escapeHtml(defaultOrderId)}">
      <div class="grid">
        <div>
          <label for="firstName">First name</label>
          <input id="firstName" name="firstName" value="Test">
        </div>
        <div>
          <label for="lastName">Last name</label>
          <input id="lastName" name="lastName" value="User">
        </div>
      </div>
      <label for="email">Email</label>
      <input id="email" name="email" type="email" value="${escapeHtml(process.env.SHOPIER_PLAYGROUND_EMAIL || 'test@example.com')}">
      <label for="phone">Phone</label>
      <input id="phone" name="phone" value="${escapeHtml(process.env.SHOPIER_PLAYGROUND_PHONE || '05000000000')}">
      <label for="productName">Product name</label>
      <input id="productName" name="productName" value="Shopier Playground Product">
      <button type="submit">Create checkout</button>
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

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
