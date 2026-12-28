---
name: checkout-cell
description: Inspect checkout settings and exercise shared storage or private application files in a test deployment.
---

# Checkout

Use the supplied private Cell base URL and pass the access secret as an HTTP header. The OpenAPI document lives at `_cell/openapi.json`.

- `GET /` validates payment settings and returns only the banner, promotion and timeout. Missing or invalid values yield HTTP 422.
- `POST /views` increments the shared view counter. Pass a nonempty `sku` to increment only that product's independent counter instead. Each call changes the selected counter.
- `POST /inventory` opens or creates the inventory table. Start with `page_index` 0, then increment while `has_more` is true. Each page holds up to 20 items. Both inventory and order reports use `has_more` by default. Send `"no_total": false` to get exact totals with the page.
- `POST /order` creates an order and reserves two units of the demo SKU atomically. `POST /order/transaction` uses the interactive transaction API for the same operation. Initialize inventory with at least two demo units first.
- `POST /stream` replaces the capacity storage key `checkout/sample` with 1 MiB of demonstration bytes and reads the data back.

Use an isolated test Space with permission to change its sample data. For failures retain `name`, `request_id` and any `storage_request_id`. An `x-cell-error` header identifies a platform failure. Check the stored state before retrying a write.

## Order and recovery exercises

- Seed the demonstration customer, order and three lines with `POST /orders/seed`. Read `POST /orders/report` with `page_index` starting at 0 and optional `no_total`. For a separate single-shop reservation first stock the demo SKU, then submit `order_no` to `POST /orders/reserve`. Retain that number to check the outcome.
- `POST /offers` creates a 60-second marker if absent. `POST /snapshots` saves two reports. Continue `POST /snapshots/next` with the returned `next` in `after` until it is null, including empty pages.
- `POST /drafts` creates a draft. Pass its `id` and its version as `if_version` to `POST /drafts/edit`. An outdated version fails without overwriting anyone's edit.
- Send JSON to POST /receipts. Include if_version to replace a known version. A missing response leaves the outcome unknown. Do not retry automatically.
- `POST /tasks/plan` initializes a sample task and proposes a fixed change. When planned, review the changes and save `submission_id` and `expected_version`. Only on approval send both to `POST /tasks/apply`. Use `POST /tasks/status` with the saved ID to check completion. A ready plan needs no further apply.

## Private file transfers

Use an authenticated application client for `POST /files` and `GET /files/{name}`. Both are HTTP-only. A Cell access secret grants access to the example, and the application session selects the file owner. Use the [OpenAPI document](openapi.json) for request fields and response types.

Keep signed upload URLs in the transfer client. Never include them in tool arguments, responses, logs or reports. The client sends only raw bytes to the upload URL. Keep the upload UUID to check `status` after a lost response. A published result identifies the original version. Pass it as `if_version` to download only that version.
