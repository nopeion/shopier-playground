import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';
import {
  ShopierApiClient,
  ShopierOsbClient,
  ShopierPaymentFlow,
  SignatureValidationError,
  verifyAndParseWebhook,
} from '@nopeion/shopier';

loadEnvFile();

const port = Number(process.env.PORT || 3000);
const maxFormBodyBytes = 1_048_576;
const checkoutPageTtlMs = 10 * 60 * 1000;
const checkoutPages = new Map();
const clientDirectory = resolve(process.cwd(), 'dist');
const receivedWebhooks = [];
const maxReceivedWebhooks = 20;

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

    if (req.method === 'GET' && url.pathname === '/health') {
      sendJson(res, { ok: true });
      return;
    }

    // Real webhook receiver: this is the URL you register with Shopier
    // (client.webhooks.create / an ngrok tunnel to this server). Verifies
    // the signature on the raw, untouched body and logs the result so you
    // can watch it land without needing the "Verify Webhook" paste-in form.
    if (req.method === 'POST' && url.pathname === '/webhook') {
      const rawBody = await readRawBody(req);
      const receivedAt = new Date().toISOString();

      try {
        const event = verifyAndParseWebhook({
          body: rawBody,
          headers: req.headers,
          webhookToken: process.env.SHOPIER_WEBHOOK_TOKEN,
        });
        recordReceivedWebhook({ receivedAt, ok: true, type: event.type, data: event.data, headers: event.headers });
        console.log(`[webhook] verified ${event.type} at ${receivedAt}`);
        sendJson(res, { ok: true });
      } catch (error) {
        recordReceivedWebhook({ receivedAt, ok: false, error: safeMessage(error), rawBody });
        console.log(`[webhook] FAILED verification at ${receivedAt}: ${safeMessage(error)}`);
        sendJson(res, { ok: false, error: safeMessage(error) }, 400);
      }
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/webhooks/received') {
      sendJson(res, { ok: true, data: receivedWebhooks });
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

    if (req.method === 'POST' && url.pathname === '/api/payments/create-link') {
      await handleJsonAction(res, async () => {
        const body = await readFormBody(req);
        const imageUrl = resolvePaymentImageUrl(optionalString(body.imageUrl));
        const hostedCheckout = body.hostedCheckout === 'on' || body.fastPay === 'on';
        const flow = new ShopierPaymentFlow({
          client: createApiClient(),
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
        return createApiClient().orders.list({
          limit: numberOrUndefined(body.limit),
          page: numberOrUndefined(body.page),
          fulfillmentStatus: enumOrUndefined(body.fulfillmentStatus),
          refundType: enumOrUndefined(body.refundType),
          customerEmail: optionalString(body.customerEmail),
          productId: optionalString(body.productId),
          // Shopier returns an empty list (not an error) when these are
          // omitted, rather than defaulting to "all time" - so this route
          // must always send a range.
          dateStart: toShopierDateTime(optionalString(body.dateStart), 'start'),
          dateEnd: toShopierDateTime(optionalString(body.dateEnd), 'end'),
        });
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/orders/get') {
      await handleJsonAction(res, async () => {
        const body = await readFormBody(req);
        return createApiClient().orders.get(requiredString(body.orderId, 'orderId'));
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/refunds/create') {
      await handleJsonAction(res, async () => {
        const body = await readFormBody(req);
        return createApiClient().refunds.create({
          orderId: requiredString(body.orderId, 'orderId'),
          amount: requiredString(body.amount, 'amount'),
          note: optionalString(body.note),
        });
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/products/list') {
      await handleJsonAction(res, async () => {
        const body = await readFormBody(req);
        return createApiClient().products.list({
          limit: numberOrUndefined(body.limit),
          page: numberOrUndefined(body.page),
          productType: enumOrUndefined(body.productType),
          stockStatus: enumOrUndefined(body.stockStatus),
        });
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/products/create') {
      await handleJsonAction(res, async () => {
        const body = await readFormBody(req);
        return createApiClient().products.create({
          title: requiredString(body.title, 'title'),
          type: requiredString(body.type, 'type'),
          shippingPayer: requiredString(body.shippingPayer, 'shippingPayer'),
          priceData: {
            currency: enumOrUndefined(body.currency) ?? 'TRY',
            price: requiredString(body.price, 'price'),
          },
          media: [{ type: 'image', url: resolvePaymentImageUrl(optionalString(body.imageUrl)), placement: 1 }],
          stockQuantity: numberOrUndefined(body.stockQuantity),
        });
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/products/get') {
      await handleJsonAction(res, async () => {
        const body = await readFormBody(req);
        return createApiClient().products.get(requiredString(body.productId, 'productId'));
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/products/delete') {
      await handleJsonAction(res, async () => {
        const body = await readFormBody(req);
        await createApiClient().products.delete(requiredString(body.productId, 'productId'));
        return { deleted: true };
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/categories/list') {
      await handleJsonAction(res, async () => createApiClient().categories.list());
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/categories/create') {
      await handleJsonAction(res, async () => {
        const body = await readFormBody(req);
        return createApiClient().categories.create({
          title: requiredString(body.title, 'title'),
          placement: numberOrUndefined(body.placement),
        });
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/categories/delete') {
      await handleJsonAction(res, async () => {
        const body = await readFormBody(req);
        await createApiClient().categories.delete(requiredString(body.categoryId, 'categoryId'));
        return { deleted: true };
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
        const client = new ShopierOsbClient({});
        return client.handle({
          res: requiredString(body.res, 'res'),
          hash: requiredString(body.hash, 'hash'),
        });
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/retry/demo') {
      await handleJsonAction(res, async () => runRetryDemo(await readFormBody(req)));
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

function createPlaygroundOrderId() {
  return `playground-${Date.now()}`;
}

function createApiClient() {
  return new ShopierApiClient({});
}

/**
 * Drives the SDK's real retry engine against a fake fetch that fails a fixed
 * number of times before succeeding, so the demo needs no Shopier account and
 * costs no API quota. onRetry is the same hook a real integration would use
 * for logging; we just collect its calls to show them in the UI.
 */
async function runRetryDemo(body) {
  const method = body.method === 'POST' ? 'POST' : 'GET';
  const failStatus = ['503', '429', '500', 'network'].includes(body.failStatus) ? body.failStatus : '503';
  const failTimes = clampInt(numberOrUndefined(body.failTimes) ?? 2, 0, 5);
  // Verified live against Shopier's API: identical Idempotency-Key headers
  // did not stop it from creating two separate products. That header alone
  // does NOT make a POST retry-safe - only retryNonIdempotent controls that.
  const forceRetry = body.forceRetry === 'on';
  const sendIdempotencyKey = body.sendIdempotencyKey === 'on';
  const sendRetryAfter = body.sendRetryAfter === 'on';

  const attempts = [];
  const startedAt = Date.now();
  const client = new ShopierApiClient({
    personalAccessToken: 'demo-token',
    fetch: createFlakyFetch({ failTimes, failStatus, sendRetryAfter }),
    retry: {
      baseDelayMs: 300,
      maxDelayMs: 4000,
      retryNonIdempotent: forceRetry,
      onRetry: (context) => {
        attempts.push({
          attempt: context.attempt,
          reason: context.reason,
          status: context.status ?? null,
          delayMs: Math.round(context.delayMs),
        });
      },
    },
  });

  const requestOptions = { method };
  if (sendIdempotencyKey && method === 'POST') {
    // Generated locally rather than imported from @nopeion/shopier's own
    // createIdempotencyKey(), so this route keeps working against whatever
    // version of the SDK is installed, including before retry support
    // shipped. Sent for demonstration only - it has no effect on retries.
    requestOptions.idempotencyKey = randomUUID();
  }

  try {
    await client.request('/demo/retry', requestOptions);
    return { outcome: 'succeeded', attempts, totalAttempts: attempts.length + 1, elapsedMs: Date.now() - startedAt };
  } catch (error) {
    const details = typeof error?.toSafeJSON === 'function' ? error.toSafeJSON() : undefined;
    return {
      outcome: 'failed',
      attempts,
      totalAttempts: attempts.length + 1,
      elapsedMs: Date.now() - startedAt,
      error: details ?? { message: safeMessage(error) },
    };
  }
}

function createFlakyFetch({ failTimes, failStatus, sendRetryAfter }) {
  let calls = 0;

  return async function flakyFetch() {
    calls += 1;

    if (calls <= failTimes) {
      if (failStatus === 'network') {
        throw new TypeError('simulated network failure');
      }

      const status = Number(failStatus);
      const headers = { 'content-type': 'application/json' };
      if (status === 429 && sendRetryAfter) headers['retry-after'] = '1';
      return new Response(JSON.stringify({ message: `simulated ${status}` }), { status, headers });
    }

    return new Response(JSON.stringify({ ok: true, attempt: calls }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
}

function clampInt(value, min, max) {
  return Math.min(max, Math.max(min, Math.trunc(value)));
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
  let size = 0;

  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxFormBodyBytes) {
      throw new Error('Request body is too large.');
    }
    chunks.push(chunk);
  }

  return Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8')).entries());
}

async function readRawBody(req) {
  const chunks = [];
  let size = 0;

  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxFormBodyBytes) {
      throw new Error('Request body is too large.');
    }
    chunks.push(chunk);
  }

  return Buffer.concat(chunks).toString('utf8');
}

function recordReceivedWebhook(entry) {
  receivedWebhooks.unshift(entry);
  receivedWebhooks.length = Math.min(receivedWebhooks.length, maxReceivedWebhooks);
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
  if (parsed.protocol !== 'https:') throw new Error('Image URL must use HTTPS.');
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
    host.startsWith('169.254.') || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:') || host.endsWith('.local');
}

function optionalString(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function requiredString(value, name) {
  const resolved = optionalString(value);
  if (!resolved) throw new Error(`${name} is required`);
  return resolved;
}

/**
 * Shopier requires dateStart/dateEnd as YYYY-MM-DDTHH:mm:ssZ; an HTML date
 * input gives YYYY-MM-DD. Anchor dateStart to the start of that day and
 * dateEnd to the end of it, so the picked day is fully included.
 */
function toShopierDateTime(dateOnly, edge) {
  if (!dateOnly) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateOnly)) {
    return `${dateOnly}T${edge === 'end' ? '23:59:59' : '00:00:00'}Z`;
  }
  return dateOnly;
}

function numberOrUndefined(value) {
  const resolved = optionalString(value);
  if (!resolved) return undefined;
  const parsed = Number(resolved);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function enumOrUndefined(value) {
  const resolved = optionalString(value);
  return resolved === '__any__' ? undefined : resolved;
}

function safeMessage(error) {
  return error instanceof Error ? error.message : 'Unknown error';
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
