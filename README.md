# Shopier Playground

Nested companion repo for manually testing the local `@nopeion/shopier` package build.

## Setup

From the parent package repo:

```bash
npm run build
cd playground
npm install
copy .env.example .env
npm run dev
```

Open `http://localhost:3115`.

For a production build:

```bash
npm run build
npm start
```

## Environment

Default credentials:

```env
SHOPIER_API_KEY=your-checkout-api-key
SHOPIER_API_SECRET=your-checkout-api-secret
SHOPIER_PAT=your-personal-access-token
SHOPIER_WEBHOOK_TOKEN=your-webhook-token
SHOPIER_OSB_USERNAME=your-osb-username
SHOPIER_OSB_PASSWORD=your-osb-password
SHOPIER_SHOP_SLUG=your-shopier-shop-slug
SHOPIER_PLAYGROUND_IMAGE_URL=https://your-domain.com/product.png
```

Named sets are useful when you need two checkout keys and two OSB keys:

```env
SHOPIER_CHECKOUT_PRIMARY_API_KEY=...
SHOPIER_CHECKOUT_PRIMARY_API_SECRET=...
SHOPIER_CHECKOUT_SECONDARY_API_KEY=...
SHOPIER_CHECKOUT_SECONDARY_API_SECRET=...

SHOPIER_PAT_PRIMARY=...
SHOPIER_PAT_SECONDARY=...

SHOPIER_OSB_PRIMARY_USERNAME=...
SHOPIER_OSB_PRIMARY_PASSWORD=...
SHOPIER_OSB_SECONDARY_USERNAME=...
SHOPIER_OSB_SECONDARY_PASSWORD=...
```

Configured names appear as credential dropdowns in the playground.

## What It Tests

- legacy checkout form creation and callback verification,
- modern PAT checkout creation through Shopier products,
- PAT REST order list/get calls,
- refund creation,
- webhook HMAC verification and event parsing,
- OSB hash verification and payload parsing,
- local package consumption through `file:..`.

## Notes

- Build the parent package before installing or reinstalling this playground.
- Do not commit `.env`.
- REST actions call the real Shopier API when valid PAT credentials are present.
- Modern checkout creates a real Shopier product, then opens checkout with fast pay. Use a public product image URL; sample or localhost URLs are rejected before the API call.
- Classic checkout now opens a local confirmation page before posting to Shopier, so 509 responses do not look like the primary path.
