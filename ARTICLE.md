# Syncing Clerk users to your backend without replay holes

Clerk's recommended way to keep your database in step with its user
directory is webhooks: `user.created`, `user.updated`, `user.deleted`
arrive as HTTP POSTs, and your handler mirrors them locally. The guide
version of this is twenty lines. The production version has to answer
three questions the happy path hides: is this delivery really from
Clerk, is it a replay of an old delivery, and have I already applied
it? This piece builds the receiver that answers all three, with tests
for each failure mode.

## What Clerk actually sends

Delivery is handled by Svix, so the headers are `svix-id`,
`svix-timestamp`, and `svix-signature` rather than anything
Clerk-branded. The signature is an HMAC-SHA256 over
`{svix-id}.{svix-timestamp}.{raw body}`, keyed with your endpoint's
signing secret — with one trap: the secret arrives as `whsec_` plus
base64, and the HMAC key is the *decoded bytes*, not the text you see
in the dashboard. Hand-rolled verifiers that use the literal string as
the key fail every time, which is why Clerk's docs tell you to install
the `svix` package and let it verify. Do that. The interesting
engineering is not the HMAC; it is everything around it.

## Rule one: verify the raw bytes, not the parsed object

The signature covers the exact bytes Clerk sent. Parse the JSON and
re-serialize it — different key order, different whitespace — and
verification fails on a perfectly genuine delivery. This is the single
most common Clerk webhook bug: a framework body-parser runs first, the
handler verifies `JSON.stringify(req.body)`, and every delivery 400s.
The fix is to capture the raw body before parsing (`express.raw()` on
that route, `req.text()` in Next.js) and verify against those bytes.
Our test suite proves the point negatively: the same event,
re-serialized with keys in a different order, is rejected.

## Rule two: the timestamp is your replay window

A captured delivery is a signed, valid request forever — unless you
check `svix-timestamp`. The Svix library rejects timestamps more than
five minutes from your clock, in either direction. That turns a leaked
delivery into a five-minute problem instead of a permanent one, at the
cost of requiring roughly synchronized clocks. Our tests cover both
edges: a ten-minute-old replay and a ten-minute-future timestamp are
both rejected before any effect is applied.

## Rule three: dedupe on `svix-id`, because retries are normal

Svix retries deliveries that don't get a 2xx, and retries reuse the
same `svix-id`. If your handler applies effects before acknowledging —
or crashes after applying but before responding — the retry applies
them again. For `user.created` that might mean a duplicate row or a
second welcome email. The contract that makes retries safe: record
the `svix-id` when you apply the effect, and if you see it again,
return 200 without re-applying. Returning 200 matters: a duplicate
that gets an error response just retries again. In production the
seen-set belongs in your database, ideally in the same transaction as
the effect itself, so "applied" and "recorded" can't drift apart.

## Rotation, and other details that bite later

During secret rotation, `svix-signature` can carry several
space-separated `v1,...` signatures; accept the delivery if any one
matches. The library handles this, but only if you pass the header
through untouched — splitting or trimming it yourself is another way
to break genuine deliveries. Two more operational notes: keep the
webhook route outside your auth middleware (a 307 to `/sign-in` is a
delivery failure Svix will retry, then give up on), and return 400 —
not 500 — for verification failures, so real bugs in your handler stay
distinguishable from forged or stale deliveries in your logs.

## What the tests prove, and what they don't

The companion code signs payloads exactly the way Svix does and drives
the handler through ten cases: valid sync, duplicate dedupe, tampered
body, re-serialized JSON, stale and future timestamps, missing
headers, rotation signatures, wrong secret, and `user.deleted`. All
ten pass. What this does not prove: behavior against a live Clerk
instance, your framework's raw-body plumbing, or database-level
atomicity of the dedupe record. Those are the three things to verify
in your own staging environment — in that order.
