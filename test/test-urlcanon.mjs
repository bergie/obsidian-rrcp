// Smoketest: URL canonicalization and the 64-bit FNV-1a url_hash match the
// gateway's NormalizeUrl component (reader.md §4). The hash vectors were
// generated with an independent Python implementation; the example.com
// vector is the gateway's own completion fixture value.
import assert from "node:assert/strict";
import { canonicalizeUrl, canonicalUrlHash, fnv1a64 } from "../src/urlcanon.js";

assert.equal(fnv1a64(""), "cbf29ce484222325");
assert.equal(fnv1a64("a"), "af63dc4c8601ec8c");
assert.equal(fnv1a64("https://example.com/a"), "046a4934057f51cf");
assert.equal(
	fnv1a64("https://bergie.iki.fi/blog/noflo-20-prep"),
	"0dbc332b004e7abd",
);
assert.equal(fnv1a64("räksmörgås"), "6c0bca7317449ece");

// Scheme and host lowercase; the path does not.
assert.equal(
	canonicalizeUrl("HTTPS://EXAMPLE.COM/Path"),
	"https://example.com/Path",
);

// Fragment stripped.
assert.equal(canonicalizeUrl("https://a.b/x#frag"), "https://a.b/x");

// Tracking parameters stripped, remaining order kept.
assert.equal(
	canonicalizeUrl("https://a.b/x?utm_source=f&keep=2&fbclid=z&keep=1"),
	"https://a.b/x?keep=2&keep=1",
);

// Trailing slash removed unless the path is the root.
assert.equal(canonicalizeUrl("https://a.b/x/"), "https://a.b/x");
assert.equal(canonicalizeUrl("https://a.b/"), "https://a.b/");

// Non-special schemes rebuild from protocol and lowercased host.
assert.equal(
	canonicalizeUrl("gemini://CAPS.example/x"),
	"gemini://caps.example/x",
);

// The combined helper: a tapped URL canonicalizes to the fixture identity.
assert.deepEqual(canonicalUrlHash("https://example.com/a/"), {
	url: "https://example.com/a",
	urlHash: "046a4934057f51cf",
});

console.log("test-urlcanon: ok");
