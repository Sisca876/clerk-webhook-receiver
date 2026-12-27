# Syncing Clerk users to your backend without replay holes

A Clerk webhook receiver sample in Node.js that verifies Svix signatures against the raw request body, deduplicates deliveries by `svix-id`, rejects replays through a timestamp freshness window, and applies out-of-order `user.updated` events in order.

See [ARTICLE.md](ARTICLE.md) for the full write-up.

## Files

- `handler.js` — `handleWebhook` / `verifyAndParse` / `applyEvent` / `createReceiver`, plus an Express adapter (`clerkWebhookMiddleware`).
- `test.js` — ten cases: valid signature applies the event, a duplicate delivery is a no-op, an expired timestamp is rejected, a tampered body fails, `user.deleted` soft-deletes the row, an out-of-order update does not overwrite a newer one, a body re-serialized after parsing fails verification, a bad secret is rejected, and the Express middleware returns 400 on a bad signature and 200 on a good one.
- `ARTICLE.md` — the accompanying article.
- `TEST-OUTPUT.txt` — captured test output.

## Run the tests

```sh
npm install
node test.js
```

No Clerk account is needed: the tests sign payloads locally with the same Svix HMAC scheme Clerk uses and verify them through the real `svix` package.

## Use it

Set `CLERK_WEBHOOK_SECRET` to the signing secret from the Clerk Dashboard, mount `clerkWebhookMiddleware` on a route that keeps the raw body (`express.raw({ type: 'application/json' })`), and apply events idempotently keyed on the Clerk user id.
