// Clerk webhook receiver: verify with the svix library Clerk's docs
// recommend, dedupe on svix-id, then sync user.created into a local store.
// Framework-free on purpose: rawBody in, {status, body} out, so it drops
// into Express (express.raw), Next.js (req.text()), or a plain http server.
const { Webhook } = require("svix");

function createHandler({ secret, store = new Map(), seen = new Set() }) {
  const wh = new Webhook(secret);
  return function handle(rawBody, headers) {
    const id = headers["svix-id"];
    const timestamp = headers["svix-timestamp"];
    const signature = headers["svix-signature"];
    if (!id || !timestamp || !signature) {
      return { status: 400, body: { error: "missing svix headers" } };
    }
    try {
      // Verifies HMAC over `${id}.${timestamp}.${rawBody}` and rejects
      // timestamps outside a 5-minute window (replay protection).
      // rawBody must be the exact bytes received: re-serialized JSON fails.
      wh.verify(rawBody, {
        "svix-id": id,
        "svix-timestamp": timestamp,
        "svix-signature": signature,
      });
    } catch {
      return { status: 400, body: { error: "verification failed" } };
    }
    // Svix retries reuse the same svix-id: dedupe before applying effects,
    // but still return 200 so the sender stops retrying.
    if (seen.has(id)) return { status: 200, body: { deduped: true } };
    seen.add(id);

    const evt = JSON.parse(rawBody);
    if (evt.type === "user.created") {
      store.set(evt.data.id, {
        email: evt.data.email_addresses?.[0]?.email_address ?? null,
        createdAt: evt.data.created_at ?? null,
      });
    }
    if (evt.type === "user.deleted") store.delete(evt.data.id);
    return { status: 200, body: { received: evt.type } };
  };
}

module.exports = { createHandler };
