.PHONY: setup ensure-bin build-examples test verify dev pack

CELL := ./bin/cell
HELLO_MANIFEST := examples/hello/Cargo.toml
PORTABLE_MANIFEST := examples/portable/Cargo.toml
WIT_COUNTER_MANIFEST := examples/wit-counter/Cargo.toml
FANOUT_MANIFEST := examples/fanout/Cargo.toml
SSE_MANIFEST := examples/sse-usage/Cargo.toml
OBSERVER_MANIFEST := examples/sse-usage/observer/Cargo.toml
EDIT_MANIFEST := examples/sse-transform/Cargo.toml
TRANSFORM_MANIFEST := examples/sse-transform/transform/Cargo.toml
CITY_GUIDE_MANIFEST := examples/city-guide/Cargo.toml
FOLIO_MANIFEST := examples/folio/Cargo.toml
CHECKOUT_MANIFEST := examples/checkout/Cargo.toml
POSTGRES_MANIFEST := examples/postgres/Cargo.toml
TEAM_DOCS_MANIFEST := examples/team-docs/Cargo.toml
PROJECT ?= examples/hello
PACKAGE ?= .local/cell.tar.gz

setup: ensure-bin
	rustup component add rustfmt clippy
	rustup target add wasm32-wasip2

ensure-bin:
	$(CELL) --ensure

build-examples:
	cargo build --manifest-path $(HELLO_MANIFEST) --target wasm32-wasip2 --release
	cargo build --manifest-path $(PORTABLE_MANIFEST) --target wasm32-wasip2 --release
	cargo build --manifest-path $(WIT_COUNTER_MANIFEST) --target wasm32-wasip2 --release
	cargo build --manifest-path $(FANOUT_MANIFEST) --target wasm32-wasip2 --release
	cargo build --manifest-path $(CITY_GUIDE_MANIFEST) --target wasm32-wasip2 --release
	cargo build --manifest-path $(FOLIO_MANIFEST) --target wasm32-wasip2 --release
	cargo build --manifest-path $(CHECKOUT_MANIFEST) --target wasm32-wasip2 --release
	cargo build --manifest-path $(POSTGRES_MANIFEST) --target wasm32-wasip2 --release
	cargo build --manifest-path $(TEAM_DOCS_MANIFEST) --target wasm32-wasip2 --release

test:
	cargo test --manifest-path crates/cell-sdk/Cargo.toml
	cargo test --manifest-path crates/cell-sdk/Cargo.toml --no-default-features --features json,p2
	cargo test --manifest-path $(HELLO_MANIFEST)
	cargo test --manifest-path $(PORTABLE_MANIFEST)
	cargo test --manifest-path $(WIT_COUNTER_MANIFEST)
	cargo test --manifest-path $(FANOUT_MANIFEST)
	cargo test --manifest-path $(SSE_MANIFEST)
	cargo test --manifest-path $(OBSERVER_MANIFEST)
	cargo test --manifest-path $(EDIT_MANIFEST)
	cargo test --manifest-path $(TRANSFORM_MANIFEST)
	cargo test -p cell-sdk --features sse,sse-callback
	cargo test --manifest-path $(CITY_GUIDE_MANIFEST)
	cargo test --manifest-path $(FOLIO_MANIFEST)
	cargo test --manifest-path $(CHECKOUT_MANIFEST)
	cargo test --manifest-path $(POSTGRES_MANIFEST)
	cargo test --manifest-path $(TEAM_DOCS_MANIFEST)
	node --test crates/cell-sdk/js/identity.test.mjs examples/team-docs/*.test.mjs

verify: build-examples test
	python3 scripts/dev/sync-developer-docs.py --check --check-examples
	cargo fmt --manifest-path crates/cell-sdk/Cargo.toml -- --check
	cargo fmt --manifest-path $(HELLO_MANIFEST) -- --check
	cargo fmt --manifest-path $(PORTABLE_MANIFEST) -- --check
	cargo fmt --manifest-path $(WIT_COUNTER_MANIFEST) -- --check
	cargo fmt --manifest-path $(FANOUT_MANIFEST) -- --check
	cargo fmt --manifest-path $(SSE_MANIFEST) -- --check
	cargo fmt --manifest-path $(OBSERVER_MANIFEST) -- --check
	cargo fmt --manifest-path $(EDIT_MANIFEST) -- --check
	cargo fmt --manifest-path $(TRANSFORM_MANIFEST) -- --check
	cargo fmt --manifest-path $(CITY_GUIDE_MANIFEST) -- --check
	cargo fmt --manifest-path $(FOLIO_MANIFEST) -- --check
	cargo fmt --manifest-path $(CHECKOUT_MANIFEST) -- --check
	cargo fmt --manifest-path $(POSTGRES_MANIFEST) -- --check
	cargo fmt --manifest-path $(TEAM_DOCS_MANIFEST) -- --check
	cargo clippy --manifest-path $(HELLO_MANIFEST) --target wasm32-wasip2 --all-targets -- -D warnings
	cargo clippy --manifest-path $(PORTABLE_MANIFEST) --target wasm32-wasip2 --all-targets -- -D warnings
	cargo clippy --manifest-path $(WIT_COUNTER_MANIFEST) --target wasm32-wasip2 --all-targets -- -D warnings
	cargo clippy --manifest-path $(FANOUT_MANIFEST) --target wasm32-wasip2 --all-targets -- -D warnings
	cargo clippy --manifest-path $(SSE_MANIFEST) --target wasm32-wasip2 --all-targets -- -D warnings
	cargo clippy --manifest-path $(EDIT_MANIFEST) --target wasm32-wasip2 --all-targets -- -D warnings
	cargo clippy --manifest-path $(CITY_GUIDE_MANIFEST) --target wasm32-wasip2 --all-targets -- -D warnings
	cargo clippy --manifest-path $(FOLIO_MANIFEST) --target wasm32-wasip2 --all-targets -- -D warnings
	cargo clippy --manifest-path $(CHECKOUT_MANIFEST) --target wasm32-wasip2 --all-targets -- -D warnings
	cargo clippy --manifest-path $(POSTGRES_MANIFEST) --target wasm32-wasip2 --all-targets -- -D warnings
	cargo clippy --manifest-path $(TEAM_DOCS_MANIFEST) --target wasm32-wasip2 --all-targets -- -D warnings

dev: ensure-bin
	$(CELL) dev --manifest-dir "$(PROJECT)"

pack: ensure-bin
	$(CELL) pack --manifest-dir "$(PROJECT)" --output "$(PACKAGE)"
