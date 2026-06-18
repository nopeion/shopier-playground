# Shopier Checkout Playground

Nested companion repo for manually testing `@nopeion/shopier` checkout form generation against the local package build.

## Setup

From the parent package repo:

```bash
npm run build
cd playground
npm install
```

Create local env values:

```bash
copy .env.example .env
```

Fill `SHOPIER_API_KEY` and `SHOPIER_API_SECRET`, then run:

```bash
npm start
```

Open `http://localhost:3000`.

## What It Tests

- server-side checkout form creation,
- `platform_order_id` generation,
- amount and currency submission,
- local package consumption through `file:..`,
- callback route shape for manual Shopier callback testing.

## Notes

- Build the parent package before installing or reinstalling this playground.
- Do not commit `.env`.
- The callback route verifies the classic Shopier callback signature, but fulfillment is intentionally not implemented.
