# Syncing Clerk users to your backend without replay holes

A Clerk webhook receiver sample in Node.js that verifies Svix signatures against the raw request body, deduplicates deliveries by `svix-id`, rejects replays through a timestamp freshness window, and applies out-of-order `user.updated` events in order.

See [ARTICLE.md](ARTICLE.md) for the full write-up.

## Files

- `handler.js` — `handleWebhook` / `verifyAndParse` / `applyEvent` / `createReceiver`, plus an Express adapter (`clerkWebhookMiddleware`).
- `test.js` — ten cases (10/10 PASS): a valid `user.created` applies once and stores the profile, a duplicate delivery returns `duplicate` without mutating the store, a replayed timestamp outside the window is rejected, a tampered body fails verification without mutating, `user.updated` refreshes profile fields, an out-of-order older update is ignored, `user.deleted` soft-deletes the record, an update for an unknown user creates the row (upsert), a missing signing secret throws a configuration error, and a garbage signature is rejected.
- `ARTICLE.md` — the accompanying article.
- `TEST-OUTPUT.txt` — captured test output.
- `package.json` — declares the `svix` dependency; CI installs it with `npm install svix`.

## Run the tests

```sh
npm install svix
node test.js
```

No Clerk account is needed: the tests sign payloads locally with the same Svix HMAC scheme Clerk uses and verify them through the real `svix` package.

## Use it

Set `CLERK_WEBHOOK_SECRET` to the signing secret from the Clerk Dashboard, mount `clerkWebhookMiddleware` on a route that keeps the raw body (`express.raw({ type: 'application/json' })`), and apply events idempotently keyed on the Clerk user id.
