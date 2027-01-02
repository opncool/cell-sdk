---
name: pg-shop
description: Read a private local product catalog, check availability or reserve stock in the PostgreSQL example.
---

# Check or reserve stock

Use the supplied base URL and private transport credential. See the [API](openapi.json) for exact inputs. Use `read_item` for a positive product ID and `compare_catalogs` to compare current and archived products.

Run `reserve_stock` only when authorized to reduce the selected product's stock by a positive quantity. An affected count of 0 means the item was missing or stock was insufficient. A count of 1 confirms the update. On a timeout or error stop and ask the operator to reconcile the write. Repeating it may reserve stock twice.

Keep database addresses and credentials out of requests, tool arguments and responses. The HTTP-only session diagnostic is for the operator's local experiment.
