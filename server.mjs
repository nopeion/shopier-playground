import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';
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
const clientDirectory = resolve(process.cwd(), 'dist');
const defaultCredentialValue = '__shopier_default__';

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

    if (req.method === 'GET' && url.pathname === '/health') {
      sendJson(res, { ok: true });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/config') {
      sendJson(res, publicConfiguration());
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
      await handleJsonAction(res, async () => verifyClassicCallback(await readFormBody(req)));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/payments/create-link') {
      await handleJsonAction(res, async () => {
        const body = await readFormBody(req);
        const imageUrl = resolvePaymentImageUrl(optionalString(body.imageUrl));
        const hostedCheckout = body.hostedCheckout === 'on' || body.fastPay === 'on';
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
          orderId: optionalString(body.orderId) ?? createPlaygroundOrderId(),
          hostedCheckout,
          customListing: hostedCheckout ? false : true,
        });

        return buildPaymentResponse(payment);
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/orders/list') {
      await handleJsonAction(res, async () => {
        const body = await readFormBody(req);
        return createApiClient(body).orders.list({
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

    if (req.method === 'POST' && url.pathname === '/api/orders/get') {
      await handleJsonAction(res, async () => {
        const body = await readFormBody(req);
        return createApiClient(body).orders.get(requiredString(body.orderId, 'orderId'));
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/refunds/create') {
      await handleJsonAction(res, async () => {
        const body = await readFormBody(req);
        return createApiClient(body).refunds.create({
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
        const client = new ShopierOsbClient({ credentialName: credentialNameFrom(body) });
        return client.handle({
          res: requiredString(body.res, 'res'),
          hash: requiredString(body.hash, 'hash'),
        });
      });
      return;
    }

    if (req.method === 'GET') {
      sendClientFile(res, url.pathname);
      return;
    }

    sendJson(res, { ok: false, error: 'Not found' }, 404);
  } catch (error) {
    const status = error instanceof SignatureValidationError ? 400 : 500;
    if ((req.url || '').startsWith('/api/') || req.method === 'POST') {
      sendJson(res, { ok: false, error: safeMessage(error) }, status);
      return;
    }
    sendHtml(res, renderError(error), status);
  }
});

server.listen(port, () => {
  console.log(`Shopier playground: http://localhost:${port}`);
});

function publicConfiguration() {
  return {
    credentials: {
      checkout: credentialChoices('checkout'),
      pat: credentialChoices('pat'),
      osb: credentialChoices('osb'),
    },
  };
}

function createCheckout(body) {
  const shopier = new Shopier({ credentialName: credentialNameFrom(body) });
  const amount = Number(body.amount || 10);
  const platformOrderId = body.platformOrderId || createPlaygroundOrderId();
  const checkout = shopier.createPayment({
    amount,
    currency: classicCurrency(body.currency),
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

function createPlaygroundOrderId() {
  return `playground-${Date.now()}`;
}

function classicCurrency(value) {
  if (value === 'USD') return Currency.USD;
  if (value === 'EUR') return Currency.EUR;
  if (value === 'TRY' || value === 'TL') return Currency.TL;

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : Currency.TL;
}

function verifyClassicCallback(body) {
  const shopier = new Shopier({ credentialName: credentialNameFrom(body) });
  const result = shopier.verifyCallback(body);

  return {
    success: result.success,
    status: result.status,
    platformOrderId: result.platformOrderId,
    paymentId: result.paymentId,
    raw: result.raw,
  };
}

function createApiClient(body) {
  const credentialName = credentialNameFrom(body);
  return credentialName
    ? new ShopierApiClient(resolvePatCredentials({ credentialName }))
    : new ShopierApiClient({});
}

function credentialNameFrom(body) {
  const name = optionalString(body.credentialName);
  return name === defaultCredentialValue ? undefined : name;
}

async function handleJsonAction(res, action) {
  try {
    sendJson(res, { ok: true, data: await action() });
  } catch (error) {
    const details = typeof error?.toSafeJSON === 'function' ? error.toSafeJSON() : undefined;
    const apiMessage = details?.details?.body?.message;
    sendJson(res, {
      ok: false,
      error: typeof apiMessage === 'string' ? apiMessage : safeMessage(error),
      details,
    }, 400);
  }
}

function buildPaymentResponse(payment) {
  const { checkoutHtml, hostedCheckoutHtml, fastPayHtml, paymentUrl, ...rest } = payment;
  const html = checkoutHtml ?? hostedCheckoutHtml ?? fastPayHtml;
  const response = { ...rest, productUrl: paymentUrl, paymentUrl };

  return html ? { ...response, checkoutUrl: storeCheckoutPage(html) } : response;
}

function storeCheckoutPage(html) {
  cleanupCheckoutPages();
  const id = randomUUID();
  checkoutPages.set(id, { html, expiresAt: Date.now() + checkoutPageTtlMs });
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
    if (page.expiresAt <= now) checkoutPages.delete(id);
  }
}

function sendClientFile(res, pathname) {
  const cleanPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const filePath = resolve(clientDirectory, cleanPath);
  const isSafePath = filePath === clientDirectory || filePath.startsWith(`${clientDirectory}${sep}`);

  if (isSafePath && existsSync(filePath) && statSync(filePath).isFile()) {
    sendFile(res, filePath);
    return;
  }

  const indexPath = resolve(clientDirectory, 'index.html');
  if (existsSync(indexPath)) {
    sendFile(res, indexPath);
    return;
  }

  sendHtml(res, renderBuildRequiredPage(), 503);
}

function sendFile(res, filePath) {
  const contentTypes = {
    '.css': 'text/css; charset=utf-8',
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.woff2': 'font/woff2',
  };
  const contentType = contentTypes[extname(filePath)] ?? 'application/octet-stream';
  res.writeHead(200, { 'content-type': contentType });
  res.end(readFileSync(filePath));
}

async function readFormBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8')).entries());
}

function loadEnvFile() {
  const envPath = resolve(process.cwd(), '.env');
  if (!existsSync(envPath)) return;

  for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const separatorIndex = trimmed.indexOf('=');
    if (separatorIndex === -1) continue;

    const key = trimmed.slice(0, separatorIndex).trim();
    const value = trimmed.slice(separatorIndex + 1).trim();
    if (key && process.env[key] === undefined) process.env[key] = value;
  }
}

function resolvePaymentImageUrl(formValue) {
  const value = formValue ?? usableDefaultImageUrl();
  if (!value) throw new Error('Image URL is required. Use a public product image URL.');

  const parsed = parsePublicImageUrl(value);
  if (isPlaceholderImageUrl(parsed)) throw new Error('Replace the sample Image URL with a real product image.');
  if (isLocalImageUrl(parsed)) throw new Error('Image URL must be public.');
  return parsed.href;
}

function usableDefaultImageUrl() {
  const value = optionalString(process.env.SHOPIER_PLAYGROUND_IMAGE_URL);
  if (!value) return undefined;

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
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error('Image URL must start with http or https.');
  return parsed;
}

function isPlaceholderImageUrl(url) {
  const host = url.hostname.toLowerCase();
  return host === 'example.com' || host.endsWith('.example.com');
}

function isLocalImageUrl(url) {
  const host = url.hostname.toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0' || host === '::1' ||
    host.startsWith('10.') || host.startsWith('192.168.') || /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
    host.startsWith('169.254.') || host.endsWith('.local');
}

function credentialChoices(type) {
  const named = namedCredentialValues(type);
  const options = [];

  if (hasDefaultCredential(type)) options.push({ value: defaultCredentialValue, label: 'Default' });
  for (const value of named) options.push({ value, label: titleCredentialName(value) });

  return { showSelector: named.length > 0, options };
}

function namedCredentialValues(type) {
  if (type === 'pat') return namedPatCredentialValues();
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
    if (!optionalString(value)) continue;
    for (const pattern of [/^SHOPIER_PAT_(.+)$/, /^SHOPIER_(.+)_PAT$/, /^SHOPIER_(.+)_PERSONAL_ACCESS_TOKEN$/]) {
      const match = envName.match(pattern);
      if (match) names.add(credentialValueFromEnvName(match[1]));
    }
  }
  return sortCredentialValues(names);
}

function namedPairCredentialValues(patterns, requiredFields) {
  const fieldsByName = new Map();
  for (const [envName, value] of Object.entries(process.env)) {
    if (!optionalString(value)) continue;
    for (const [pattern, field] of patterns) {
      const match = envName.match(pattern);
      if (!match) continue;
      const name = credentialValueFromEnvName(match[1]);
      const fields = fieldsByName.get(name) ?? new Set();
      fields.add(field);
      fieldsByName.set(name, fields);
    }
  }

  const names = new Set();
  for (const [name, fields] of fieldsByName.entries()) {
    if (requiredFields.every((field) => fields.has(field))) names.add(name);
  }
  return sortCredentialValues(names);
}

function hasDefaultCredential(type) {
  if (type === 'pat') {
    return Boolean(optionalString(process.env.SHOPIER_PAT) || optionalString(process.env.SHOPIER_PERSONAL_ACCESS_TOKEN) || optionalString(process.env.SHOPIER_ACCESS_TOKEN));
  }
  if (type === 'checkout') return Boolean(optionalString(process.env.SHOPIER_API_KEY) && optionalString(process.env.SHOPIER_API_SECRET));
  if (type === 'osb') return Boolean(optionalString(process.env.SHOPIER_OSB_USERNAME) && optionalString(process.env.SHOPIER_OSB_PASSWORD));
  return false;
}

function sortCredentialValues(names) {
  return Array.from(names).sort((left, right) => credentialRank(left) - credentialRank(right) || left.localeCompare(right));
}

function credentialRank(value) {
  if (value === 'primary') return 0;
  if (value === 'secondary') return 1;
  return 2;
}

function credentialValueFromEnvName(value) {
  return value.toLowerCase().replace(/_+/g, '-');
}

function titleCredentialName(value) {
  return value.split(/[-_]+/g).filter(Boolean).map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(' ');
}

function optionalString(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function requiredString(value, name) {
  const resolved = optionalString(value);
  if (!resolved) throw new Error(`${name} is required`);
  return resolved;
}

function numberOrUndefined(value) {
  const resolved = optionalString(value);
  if (!resolved) return undefined;
  const parsed = Number(resolved);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function enumOrUndefined(value) {
  return optionalString(value);
}

function safeMessage(error) {
  return error instanceof Error ? error.message : 'Unknown error';
}

function renderClassicCheckoutPage(checkout, platformOrderId) {
  return `<!doctype html>
<html lang="en" class="dark">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Classic Checkout</title>
  <style>
    :root { color-scheme: dark; --bg:#17131b; --card:#211b25; --text:#f5f1f7; --muted:#b5abbc; --line:#3c3043; --purple:#bb8cff; }
    * { box-sizing:border-box; } body { min-height:100vh; margin:0; display:grid; place-items:center; padding:24px; background:var(--bg); color:var(--text); font:14px Inter,system-ui,sans-serif; }
    main { width:min(520px,100%); border:1px solid var(--line); border-radius:10px; background:var(--card); padding:24px; }
    h1 { margin:0; font-size:20px; } p { margin:8px 0 0; color:var(--muted); line-height:1.5; } .meta { display:grid; gap:8px; margin:20px 0; padding:14px; border:1px solid var(--line); border-radius:8px; background:#1b161f; color:var(--muted); } code { color:var(--text); overflow-wrap:anywhere; }
    .actions { display:flex; gap:10px; flex-wrap:wrap; } button,a { min-height:38px; display:inline-flex; align-items:center; justify-content:center; border-radius:6px; padding:0 14px; font:inherit; font-weight:600; text-decoration:none; } button { border:0; background:var(--purple); color:#21132f; cursor:pointer; } a { border:1px solid var(--line); color:var(--text); }
  </style>
</head>
<body><main>
  <h1>Classic Checkout</h1>
  <p>Review the payment destination, then continue.</p>
  <div class="meta"><span>Order ID: <code>${escapeHtml(platformOrderId)}</code></span><span>Destination: <code>${escapeHtml(checkout.actionUrl)}</code></span></div>
  <form method="post" action="${escapeHtml(checkout.actionUrl)}">${checkout.hiddenInputs}<div class="actions"><button type="submit">Open checkout</button><a href="/">Back</a></div></form>
</main></body></html>`;
}

function renderCheckoutExpiredPage() {
  return renderSimplePage('Checkout expired', 'Create a new checkout from the playground.');
}

function renderBuildRequiredPage() {
  return renderSimplePage('Build required', 'Run npm run build, or use npm run dev while working locally.');
}

function renderError(error) {
  return renderSimplePage('Playground error', safeMessage(error));
}

function renderSimplePage(title, message) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>body{min-height:100vh;margin:0;display:grid;place-items:center;padding:24px;background:#17131b;color:#f5f1f7;font:14px system-ui,sans-serif}main{width:min(420px,100%);border:1px solid #3c3043;border-radius:10px;background:#211b25;padding:24px}h1{margin:0;font-size:20px}p{margin:10px 0 20px;color:#b5abbc;line-height:1.5}a{color:#d3b6ff}</style></head><body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p><a href="/">Back</a></main></body></html>`;
}

function sendHtml(res, html, status = 200) {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' });
  res.end(html);
}

function sendJson(res, payload, status = 200) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload, null, 2));
}

function escapeHtml(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
