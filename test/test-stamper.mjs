// Smoketest: the WASM stamp engine installs and mines RNS 1.6.2 stamps
// fast enough for browser use — this is what keeps announce stamps on
// without freezing the tab.
import assert from "node:assert/strict";
import { generateStamp } from "@reticulum/core/src/utils/stamps.js";
import { useWasmStamper } from "@reticulum/wasm-stamper";

useWasmStamper();

const material = new TextEncoder().encode("obsidian-rrcp announce");
const started = Date.now();
const [stamp] = await generateStamp(material, 4);
const elapsed = Date.now() - started;

assert.ok(stamp instanceof Uint8Array, "stamp bytes");
assert.ok(stamp.length > 0, "stamp not empty");
assert.ok(elapsed < 5000, `mining took ${elapsed}ms, must stay interactive`);

console.log(`test-stamper: ok (cost 4 in ${elapsed}ms)`);
