// Smoketest: the URL cache keeps `var/cache/url.tsv` sorted for binary
// search, updates in place, and tolerates malformed rows.
import assert from "node:assert/strict";
import { UrlCache } from "../src/cache.js";
import { VaultFs } from "../src/fs.js";
import { MockAdapter } from "./helpers/mock-adapter.mjs";

const adapter = new MockAdapter();
const fs = new VaultFs(adapter, "RRCP");
// The cache lives inside the workspace tree; production runs init first.
await fs.mkdir("var/cache", { recursive: true });
const cache = new UrlCache(fs);

// An absent cache file is an empty cache.
assert.deepEqual(await cache.entries(), []);
assert.equal(await cache.lookup("046a4934057f51cf"), null);

// Upserts keep rows sorted ascending by hash.
await cache.upsert("046a4934057f51cf", "https://example.com/a");
await cache.upsert("00000000000000ff", "https://example.com/early");
await cache.upsert("ffffffffffffffff", "https://example.com/late");
assert.deepEqual(
	(await cache.entries()).map(([hash]) => hash),
	["00000000000000ff", "046a4934057f51cf", "ffffffffffffffff"],
);
const text = new TextDecoder().decode(await fs.readFile("var/cache/url.tsv"));
assert.ok(text.endsWith("\n"), "file ends with a newline");
assert.ok(text.includes("00000000000000ff\thttps://example.com/early\n"));

// Lookup hits and misses over the sorted file.
assert.equal(await cache.lookup("046a4934057f51cf"), "https://example.com/a");
assert.equal(
	await cache.lookup("00000000000000ff"),
	"https://example.com/early",
);
assert.equal(
	await cache.lookup("ffffffffffffffff"),
	"https://example.com/late",
);
assert.equal(await cache.lookup("1234567890abcdef"), null);

// A duplicate hash updates the URL in place instead of duplicating.
await cache.upsert("046a4934057f51cf", "https://example.com/a2");
assert.equal(await cache.lookup("046a4934057f51cf"), "https://example.com/a2");
assert.equal((await cache.entries()).length, 3);

// Invalid input throws before touching the file.
await assert.rejects(() => cache.upsert("zz", "https://a"));
await assert.rejects(() => cache.upsert("046a4934057f51cf", ""));

// Large-file binary search: 200 deterministic pseudo-random rows.
const rows = [];
let seed = 42;
const rand = () => {
	seed = (seed * 1103515245 + 12345) % 2147483648;
	return seed;
};
const seen = new Set();
while (rows.length < 200) {
	const hash =
		rand().toString(16).padStart(8, "0") + rand().toString(16).padStart(8, "0");
	if (seen.has(hash)) continue;
	seen.add(hash);
	rows.push([hash, `https://example.com/${hash}`]);
}
for (const [hash, url] of rows) {
	await cache.upsert(hash, url);
}
const entries = await cache.entries();
const sorted = [...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
assert.deepEqual(
	entries.map(([h]) => h),
	sorted.map(([h]) => h),
);
for (const [hash, url] of rows) {
	assert.equal(await cache.lookup(hash), url, `lookup ${hash}`);
}

// Malformed rows in the file are dropped, not fatal.
await fs.writeFile(
	"var/cache/url.tsv",
	new TextEncoder().encode(
		"garbage\n046a4934057f51cf\thttps://example.com/a\n\n",
	),
);
const cleaned = await cache.entries();
assert.deepEqual(cleaned, [["046a4934057f51cf", "https://example.com/a"]]);

console.log("test-cache: ok");
