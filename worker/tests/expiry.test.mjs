import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// Exercise the real login methods with a controllable clock. Miniflare tests
// separately cover the deployed module boundary and concurrent redemption.
const hooks = registerHooks({
  resolve(name, context, next) {
    if (name !== "cloudflare:workers") return next(name, context);
    return {
      shortCircuit: true,
      url: "data:text/javascript,export class DurableObject {constructor(ctx){this.ctx=ctx}}",
    };
  },
});
const { Login } = await import("../src/index.mjs");
hooks.deregister();

test("expired callbacks and receipts fail even when the storage alarm runs late", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 700000 });
  const records = new Map();
  let alarm;
  const login = new Login({
    blockConcurrencyWhile: (run) => run(),
    storage: {
      put: (k, v) => records.set(k, v),
      get: (k) => records.get(k),
      setAlarm: (when) => (alarm = when),
      deleteAll: () => records.clear(),
    },
  });
  const proof = await login.begin(41372);
  const { receipt } = await login.accept("only-for-this-test");
  assert.equal(alarm, 880000);
  t.mock.timers.tick(180000);
  assert.equal(await login.take(proof, receipt), null);
  await login.alarm();
  assert.equal(records.size, 0);
  await login.begin(41372);
  t.mock.timers.tick(180001);
  assert.equal(await login.accept("too-late"), null);
  await login.alarm();
  assert.equal(records.size, 0);
});
