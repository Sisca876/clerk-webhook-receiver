// Signs payloads exactly the way Svix/Clerk do (HMAC-SHA256 over
// id.timestamp.rawBody, key = base64-decoded whsec_ secret) and drives
// handler.js through valid, tampered, replayed, duplicated, and
// rotation deliveries. Run: node test.js
const crypto = require("node:crypto");
const assert = require("node:assert");
const { createHandler } = require("./handler");

// Local test secret only (whsec_ + base64), never a real Clerk secret.
const SECRET = "whsec_" + Buffer.from("argot-sample-test-secret-0123456").toString("base64");
const OLD_SECRET = "whsec_" + Buffer.from("argot-sample-old-secret-01234567").toString("base64");

function sign(secret, id, timestamp, rawBody) {
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const sig = crypto.createHmac("sha256", key)
    .update(`${id}.${timestamp}.${rawBody}`).digest("base64");
  return `v1,${sig}`;
}
function delivery(id, evt, { secret = SECRET, timestamp = Math.floor(Date.now() / 1000), extraSig = null } = {}) {
  const rawBody = JSON.stringify(evt);
  let signature = sign(secret, id, timestamp, rawBody);
  if (extraSig) signature = `${sign(extraSig, id, timestamp, rawBody)} ${signature}`;
  return [rawBody, { "svix-id": id, "svix-timestamp": String(timestamp), "svix-signature": signature }];
}
const userCreated = {
  type: "user.created", object: "event",
  data: { id: "user_2abc", created_at: 1767225600000,
    email_addresses: [{ email_address: "ada@example.com" }] },
};

let passed = 0;
function check(name, fn) { fn(); passed++; console.log(`ok - ${name}`); }

const store = new Map();
const handle = createHandler({ secret: SECRET, store });

check("valid user.created syncs into store", () => {
  const res = handle(...delivery("msg_1", userCreated));
  assert.strictEqual(res.status, 200);
  assert.strictEqual(store.get("user_2abc").email, "ada@example.com");
});
check("duplicate svix-id deduped, effect applied once", () => {
  store.delete("user_2abc"); // prove the retry does not re-apply
  const res = handle(...delivery("msg_1", userCreated));
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.body.deduped, true);
  assert.strictEqual(store.has("user_2abc"), false);
});
check("tampered body rejected", () => {
  const [raw, headers] = delivery("msg_2", userCreated);
  const res = handle(raw.replace("ada@", "eve@"), headers);
  assert.strictEqual(res.status, 400);
});
check("re-serialized JSON (key order changed) rejected: raw body matters", () => {
  const [, headers] = delivery("msg_3", userCreated);
  const reserialized = JSON.stringify({ data: userCreated.data, object: "event", type: "user.created" });
  assert.strictEqual(handle(reserialized, headers).status, 400);
});
check("stale timestamp (replay, 10 min old) rejected", () => {
  const old = Math.floor(Date.now() / 1000) - 600;
  assert.strictEqual(handle(...delivery("msg_4", userCreated, { timestamp: old })).status, 400);
});
check("future timestamp beyond window rejected", () => {
  const future = Math.floor(Date.now() / 1000) + 600;
  assert.strictEqual(handle(...delivery("msg_5", userCreated, { timestamp: future })).status, 400);
});
check("missing svix headers rejected 400", () => {
  assert.strictEqual(handle(JSON.stringify(userCreated), {}).status, 400);
});
check("secret rotation: header with old+new signatures accepted", () => {
  const res = handle(...delivery("msg_6", userCreated, { extraSig: OLD_SECRET }));
  assert.strictEqual(res.status, 200);
  assert.strictEqual(store.get("user_2abc").email, "ada@example.com");
});
check("wrong secret rejected", () => {
  assert.strictEqual(handle(...delivery("msg_7", userCreated, { secret: OLD_SECRET })).status, 400);
});
check("user.deleted removes synced user", () => {
  const res = handle(...delivery("msg_8", { type: "user.deleted", object: "event", data: { id: "user_2abc" } }));
  assert.strictEqual(res.status, 200);
  assert.strictEqual(store.has("user_2abc"), false);
});

console.log(`\n${passed}/10 PASS`);
