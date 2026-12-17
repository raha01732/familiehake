import assert from "node:assert/strict";
import { test } from "node:test";
import { isAuthorizedCronRequest } from "../src/lib/cron-auth.ts";

const req = (auth?: string) =>
  ({ headers: new Headers(auth ? { authorization: auth } : {}) }) as unknown as Parameters<
    typeof isAuthorizedCronRequest
  >[0];

test("cron-auth: ohne CRON_SECRET wird außerhalb von development abgelehnt", () => {
  const env = process.env as Record<string, string | undefined>;
  const prev = { s: env.CRON_SECRET, n: env.NODE_ENV };
  delete env.CRON_SECRET;
  env.NODE_ENV = "production";
  assert.equal(isAuthorizedCronRequest(req()), false);
  assert.equal(isAuthorizedCronRequest(req("Bearer x")), false);
  env.CRON_SECRET = prev.s;
  env.NODE_ENV = prev.n;
});

test("cron-auth: mit CRON_SECRET zählt nur der exakte Bearer-Token", () => {
  const env = process.env as Record<string, string | undefined>;
  const prev = env.CRON_SECRET;
  env.CRON_SECRET = "geheim";
  assert.equal(isAuthorizedCronRequest(req("Bearer geheim")), true);
  assert.equal(isAuthorizedCronRequest(req("Bearer falsch")), false);
  assert.equal(isAuthorizedCronRequest(req()), false);
  env.CRON_SECRET = prev;
});
