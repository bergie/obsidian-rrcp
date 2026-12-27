// Smoketest: persisted interface entries coerce into valid settings, and
// corrupt entries drop instead of breaking plugin load.
import assert from "node:assert/strict";
import { coerceInterfaces } from "../src/settings.js";

// Valid entries pass through with normalized shape.
assert.deepEqual(coerceInterfaces([{ type: "websocket", url: "wss://a" }]), [
	{ type: "websocket", url: "wss://a" },
]);

// Extra fields are dropped; only type and url survive.
assert.deepEqual(
	coerceInterfaces([{ type: "websocket", url: "wss://b", junk: 1 }]),
	[{ type: "websocket", url: "wss://b" }],
);

// Unknown transport types, empty URLs, and junk entries are dropped.
assert.deepEqual(coerceInterfaces([{ type: "tcp", url: "127.0.0.1" }]), []);
assert.deepEqual(coerceInterfaces([{ type: "websocket", url: "" }]), []);
assert.deepEqual(coerceInterfaces([null, "x", 42]), []);

// A corrupted document degrades to an empty list, never a throw.
assert.deepEqual(coerceInterfaces(undefined), []);
assert.deepEqual(coerceInterfaces("wss://a"), []);
assert.deepEqual(coerceInterfaces({ type: "websocket" }), []);

console.log("test-settings: ok");
