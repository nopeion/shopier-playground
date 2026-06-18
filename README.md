# Shopier Playground

Nested companion repo for manually testing the local `@nopeion/shopier` package build.

## Setup

From the parent package repo:

```bash
npm run build
cd playground
npm install
copy .env.example .env
npm start
```

Open `http://localhost:3000`.

## Environment

Default credentials:

```env
SHOPIER_API_KEY=your-checkout-api-key
SHOPIER_API_SECRET=your-checkout-api-secret
SHOPIER_PAT=your-personal-access-token
SHOPIER_WEBHOOK_TOKEN=your-webhook-token
SHOPIER_OSB_USERNAME=your-osb-username
SHOPIER_OSB_PASSWORD=your-osb-password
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

Use `primary`, `secondary`, or another configured name in the playground credential fields.

## What It Tests

- classic checkout form creation and callback verification,
- PAT REST order list/get calls,
- refund creation,
- webhook HMAC verification and event parsing,
- OSB hash verification and payload parsing,
- local package consumption through `file:..`.

## Notes

- Build the parent package before installing or reinstalling this playground.
- Do not commit `.env`.
- REST actions call the real Shopier API when valid PAT credentials are present.
