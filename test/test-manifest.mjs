// Smoketest: the plugin files a community-store submission needs exist and are valid.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const manifest = JSON.parse(readFileSync("manifest.json", "utf8"));

assert.equal(manifest.id, "obsidian-rrcp");
assert.ok(manifest.name.length > 0, "manifest.name is required");
assert.ok(
	manifest.description.length <= 250,
	"manifest.description must be at most 250 characters",
);
assert.match(
	manifest.version,
	/^\d+\.\d+\.\d+$/,
	"manifest.version must be semver",
);
assert.ok(manifest.minAppVersion, "manifest.minAppVersion is required");
assert.equal(manifest.isDesktopOnly, false);

assert.equal(
	typeof JSON.parse(readFileSync("versions.json", "utf8")),
	"object",
);
assert.ok(
	readFileSync("styles.css", "utf8").length >= 0,
	"styles.css must exist",
);
