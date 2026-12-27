# obsidian-rrcp — POSIX make entry point
# Single Obsidian plugin at the repo root (community store convention).
# Targets: main.js (plugin bundle), check (tsc --checkJs),
#          test (node smoketests), lint (biome), clean

NODE ?= node
BIOME ?= $(BIN)/biome
BIN := node_modules/.bin

UI := $(wildcard src/*.js)
TESTS := $(wildcard test/test-*.mjs)

.PHONY: all check test lint clean

all: main.js

main.js: $(UI) node_modules/.install-stamp
	$(BIN)/esbuild src/main.js --bundle --outfile=$@ \
		--format=cjs --platform=browser --charset=utf8 \
		--alias:node:fs/promises=./src/shims/node-fs-promises.js \
		--external:obsidian --external:electron

node_modules/.install-stamp: package.json
	npm install --no-audit --no-fund
	@npm install-scripts approve esbuild >/dev/null 2>&1 || true
	@npm rebuild esbuild >/dev/null 2>&1 || true
	touch $@

check: node_modules/.install-stamp
	$(BIN)/tsc --noEmit --checkJs --target es2022 --module nodenext \
		--moduleResolution nodenext --strict --allowJs --types node

test: node_modules/.install-stamp
	@for t in $(TESTS); do \
		echo "== $$t"; $(NODE) $$t || exit 1; \
	done

lint:
	$(BIOME) check --write src test scripts

clean:
	rm -f main.js
