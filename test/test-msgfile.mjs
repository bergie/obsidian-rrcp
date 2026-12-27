// Smoketest: the spool message codec is byte-compatible with the gateway's
// lib/msgfile.js (docs/utility.md §7.6).
import assert from "node:assert/strict";
import { END_MARKER, parseMsgFile, serializeMsgFile } from "../src/msgfile.js";

const ENC = new TextEncoder();

// Serializing the reader/fetch job record reproduces the gateway README
// example byte for byte.
const job = serializeMsgFile({
	schema: "reader/fetch",
	id: "19b4e02a77c1d804",
	url: "https://bergie.iki.fi/blog/noflo-20-prep/",
	kind: "article",
});
assert.ok(job.ok);
assert.equal(
	job.value,
	[
		"schema: reader/fetch",
		"id: 19b4e02a77c1d804",
		"",
		"url: https://bergie.iki.fi/blog/noflo-20-prep/",
		"kind: article",
		`${END_MARKER}`,
		"",
	].join("\n"),
);

// Parsing the gateway's real completion sample (spool/in/fetch/00000001.msg)
// yields the documented headers and body.
const completion = parseMsgFile(
	ENC.encode(
		[
			"schema: reader/fetch-status",
			"id: 00000001id",
			"",
			"seq: 00000001",
			"url_hash: 046a4934057f51cf",
			"url: https://example.com/a",
			"state: DONE",
			"rev: 1",
			`${END_MARKER}`,
			"",
		].join("\n"),
	),
	"sample",
);
assert.ok(completion.ok);
assert.deepEqual(completion.value.headers, {
	schema: "reader/fetch-status",
	id: "00000001id",
});
assert.deepEqual(completion.value.body, {
	seq: "00000001",
	url_hash: "046a4934057f51cf",
	url: "https://example.com/a",
	state: "DONE",
	rev: "1",
});

// Scalar round-trip.
const scalar = serializeMsgFile({ schema: "x", id: "i", a: "1", b: "two" });
assert.ok(scalar.ok);
const back = parseMsgFile(ENC.encode(scalar.value), "rt");
assert.ok(back.ok);
assert.deepEqual(back.value.headers, { schema: "x", id: "i" });
assert.deepEqual(back.value.body, { a: "1", b: "two" });

// Newline folding: a multi-line body value round-trips through continuation.
const folded = serializeMsgFile({ id: "i", note: "one\ntwo" });
assert.ok(folded.ok);
assert.ok(folded.value.includes("note: one\n two"));
const foldedBack = parseMsgFile(ENC.encode(folded.value), "fold");
assert.ok(foldedBack.ok);
assert.equal(foldedBack.value.body.note, "one\ntwo");

// Tab rows: an array value becomes one row, rows of rows become many.
const rows = serializeMsgFile({
	id: "i",
	items: ["a", "b"],
	grid: [
		["1", "2"],
		["3", "4"],
	],
});
assert.ok(rows.ok);
assert.ok(rows.value.includes("items:\ta\tb"));
assert.ok(rows.value.includes("grid:\t1\t2"));
assert.ok(rows.value.includes("grid:\t3\t4"));
const rowsBack = parseMsgFile(ENC.encode(rows.value), "rows");
assert.ok(rowsBack.ok);
// A single serialized row parses back as an array of rows (codec shape).
assert.deepEqual(rowsBack.value.body.items, [["a", "b"]]);
assert.deepEqual(rowsBack.value.body.grid, [
	["1", "2"],
	["3", "4"],
]);

// Parse errors surface as reasons, not throws.
assert.ok(
	!parseMsgFile(ENC.encode("schema: x\n\nkind: y\n"), "e1").ok,
	"missing terminator",
);
assert.ok(
	!parseMsgFile(ENC.encode("schema: x\n\nkind: y\n\nurl: z\n--end--\n"), "e2")
		.ok,
	"blank line inside body",
);
assert.ok(
	!parseMsgFile(ENC.encode("schema: x\nschema: y\n\n--end--\n"), "e3").ok,
	"duplicate key",
);
assert.ok(
	!parseMsgFile(ENC.encode("schema: x\n\nkind: a\tb\n--end--\n"), "e4").ok,
	"tab in scalar",
);
assert.ok(
	!parseMsgFile(new Uint8Array(2049).fill(32), "e5").ok,
	"oversized message",
);
assert.ok(
	!parseMsgFile(ENC.encode("schema: x\n\nbad line\n--end--\n"), "e6").ok,
	"line without key",
);

console.log("test-msgfile: ok");
