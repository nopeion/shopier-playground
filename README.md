# Shopier Playground

Interactive companion app for [`@nopeion/shopier`](https://www.npmjs.com/package/@nopeion/shopier). It exercises PAT hosted checkout, REST API calls, REST webhook verification, and OSB verification without exposing credentials to the browser.

## Requirements

- Node.js 18 or later
- An installed `@nopeion/shopier` 2.x release

## Setup

```bash
git clone https://github.com/nopeion/shopier-playground.git
cd shopier-playground
npm install
copy .env.example .env
npm run dev
```

Open `http://localhost:3115` while developing. For a production build:

```bash
npm run build
npm start
```

## Environment

Keep real credentials in `.env`, which is ignored by git. Values are only read by `server.mjs`.

```env
SHOPIER_PAT=your-personal-access-token
SHOPIER_WEBHOOK_TOKEN=your-webhook-token
SHOPIER_OSB_USERNAME=your-osb-username
SHOPIER_OSB_PASSWORD=your-osb-password
SHOPIER_SHOP_SLUG=your-shopier-shop-slug
SHOPIER_PLAYGROUND_IMAGE_URL=https://cdn.example.com/product.png
```

The playground always uses these default variables — there is no per-request credential picker. If you need to test against more than one Shopier account, edit `.env` and restart the dev server. (The SDK itself still supports named credential sets for multi-account apps via `resolvePatCredentials({ credentialName })` and `resolveOsbCredentials({ credentialName })`; the playground just doesn't expose a selector for it.)

## What It Tests

- PAT hosted checkout creation through Shopier products,
- PAT REST order list/get calls,
- refund creation,
- webhook HMAC verification and event parsing,
- OSB hash verification and payload parsing.

## Security Notes

- Never commit `.env` or place tokens in frontend code.
- REST actions call the real Shopier API when valid PAT credentials are present.
- Hosted checkout creates a real Shopier product and opens checkout. Use a public HTTPS product image URL; placeholders and local/private addresses are rejected before the API call.
- The playground limits incoming form bodies to 1 MiB and keeps generated checkout pages in memory for ten minutes.
