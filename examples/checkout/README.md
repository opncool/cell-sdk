# Checkout

The example runs in a private Cell. The [operation guide](_cell/SKILL.md) covers orders, inventory, settings and recovery. The [OpenAPI document](_cell/openapi.json) describes the HTTP requests and responses.

[All examples](../README.md) · [Local setup](../../docs/development.md#resources-live) · [Handler](src/lib.rs)

Use a fresh copy of the kit with the [matching CLI and Rust tools](../../docs/development.md#first-setup). Put `cell` on your PATH. These shell commands use `jq` to carry IDs and versions between calls. The direct upload also uses the Python 3 standard library. Each section works on its own in a fresh project. You can also run them in order once.

In two terminals, change to `examples/checkout`. Start the private service in the first terminal. These UUIDs are local test identities for the file example.

```sh
cell dev --realm 46ccfd36-1852-4258-b80f-40e29012e3ee \
  --user 5429932f-6d12-4eaf-ae6f-d45b7f02e589 \
  --user af294dc6-9a37-49e2-95b8-3361e525493e
```

Use the second terminal for the calls below. They read and change **local** data. Press Ctrl-C to stop the server. Settings, test records and files persist in `.cell/resources/`. Start with another fresh copy to repeat an exercise that requires empty state. Keep `.cell/` private. If a write times out, check the original key, record or receipt before retrying.

<a id="ex-data-01"></a>

## EX-DATA-01. Inherit a banner and keep a payment token private

[Configuration by key](../../docs/development.md#config-by-key) · [Settings handler](src/lib.rs)

```sh
cell invoke / --expect-status 422
cell resource config apply --input - <<'JSON'
{"items":[{"key":"PAYMENT_URL","value":"https://pay.example.invalid"},
          {"key":"PAYMENT_TOKEN","kind":"secret","cell":"checkout","value":"local-fixture"},
          {"key":"WELCOME_BANNER","value":"Hello"},
          {"key":"WELCOME_BANNER","cell":"checkout","value":""}]}
JSON
cell invoke / --expect-status 200
echo '{"cell":"checkout"}' | cell resource config list --input -
echo '{"items":[{"cell":"checkout","key":"WELCOME_BANNER","delete":true}]}' | cell resource config apply --input -
cell invoke /
```

The first request lacks required settings. The next shows an empty banner, a default timeout of 3000 ms and no token. The list shows the secret's metadata. Removing the empty Cell override restores `Hello` from the Space. Change the shared banner to try your own default. Use synthetic values here. The handler validates settings without contacting a payment service. For real settings, use a [dedicated environment file](../../docs/development.md#checkout-config) or a secret input channel.

<a id="ex-data-02"></a>

## EX-DATA-02. Count product views and reserve a short-lived offer

[Choosing KV](../../docs/development.md#resource-selection) · [Counters](src/lib.rs) · [Marker](src/recipes.rs)

```sh
cell invoke /views --body-json '{"sku":"pen"}'
cell invoke /views --body-json '{"sku":"book"}'
cell invoke /views --body-json '{"sku":"pen"}'
echo '{"key":"checkout/views/sku/pen"}' | cell resource kv get --input -
cell invoke -X POST /offers --expect-status 200
cell invoke -X POST /offers --expect-status 412
```

Expect counts 1, 1 and 2. Replace `pen` in both the request and key to count another SKU. Omitting `sku` uses a separate shared counter. Each increment changes state. Repeat the offer within 60 seconds to see the conditional write fail. The marker can expire, so use a durable business key for orders.

<a id="ex-data-03"></a>

## EX-DATA-03. Stream a snapshot and continue past expired reports

[Snapshots and cursors](../../docs/development.md#resource-examples) · [Writer and reader](src/lib.rs) · [Report listing](src/recipes.rs)

```sh
cell invoke -X POST /stream
echo '{"key":"checkout/sample"}' | cell resource capacity stat --input -
cell invoke -X POST /snapshots
sleep 2
page=$(cell invoke -X POST /snapshots/next --json --fail)
printf '%s\n' "$page" | jq '.body'
while printf '%s\n' "$page" | jq -e '.body.next != null' >/dev/null; do
  cursor=$(printf '%s\n' "$page" | jq -c '{after:.body.next}')
  page=$(cell invoke /snapshots/next --body-json "$cursor" --json --fail) || break
  printf '%s\n' "$page" | jq '.body'
done
```

The stream replaces `checkout/sample` with 1,048,576 bytes. Expect `valid` to be true and the stored size to match. Report `a` expires after one second. A page with no live items can still lead to report `b` with total 2. Finish only when `next` is null. On a failed page, retain the previous cursor for retry. For a different report series, change `REPORTS` and the corresponding write keys together.

<a id="ex-data-04"></a>

## EX-DATA-04. Join customers to orders and page through the lines

[Table queries](../../docs/development.md#tables-query-example) · [Models, references and filters](src/tables.rs)

```sh
cell invoke -X POST /orders/seed
cell invoke -X POST /orders/seed
cell invoke /orders/report --body-json '{"page_index":0}'
cell invoke /orders/report --body-json '{"page_index":1}'
cell invoke /orders/report --body-json '{"page_index":0,"no_total":false}'
```

Both seeds upsert the same demonstration rows. Expect one order for Ada. The `lines` pages show Keyboard and Mouse, then Mouse pad. Follow `has_more` until false, or request totals to see three lines on two pages. Start at zero. A negative index returns 400. When changing the shop or order number, update both the seed and the report filters. Keep the line number in the sort order for stable pages.

<a id="ex-data-05"></a>

## EX-DATA-05. Reserve stock once and roll back an incomplete order

[Order invariants](../../docs/development.md#orders) · [Business key](src/tables.rs) · [Atomic and interactive transactions](src/lib.rs)

```sh
cell invoke -X POST /orders/seed
cell invoke -X POST /inventory
echo '{"name":"inventory","values":{"sku":"demo","qty":5}}' | cell resource tables insert --input -
cell invoke /orders/reserve --body-json '{"order_no":"web-0042"}' --expect-status 200
cell invoke /orders/reserve --body-json '{"order_no":"web-0042"}' --expect-status 409
echo '{"name":"checkout_orders","key":{"order_no":"web-0042"}}' | cell resource tables get --input -
cell invoke -X POST /order/transaction --expect-status 200
cell invoke -X POST /order --expect-status 409
cell resource transaction atomic --input - <<'JSON'
{"items":[{"resource":"tables","action":"get","body":{"name":"inventory","key":{"sku":"demo"}}},
          {"resource":"documents","action":"count","body":{"name":"orders"}}]}
JSON
```

The first reservation uses two units. Its duplicate hits a unique key and uses none. Choose a distinct `order_no` per intended reservation. After a lost response, check that number and match the saved details. The last two routes write separate document orders without a business key. Only one more pair fits, leaving one unit and one document. A 409 for insufficient stock must leave both unchanged. Avoid replaying either document write after a disconnect.

<a id="ex-data-06"></a>

## EX-DATA-06. Edit a nested document without losing a sibling field

[Document paths](../../docs/development.md#resource-examples) · [Draft handler](src/recipes.rs)

```sh
draft=$(cell invoke -X POST /drafts --json --fail)
edit=$(printf '%s\n' "$draft" | jq -c '{id:.body.id,if_version:.body.version}')
cell invoke /drafts/edit --body-json "$edit" --expect-status 200
cell invoke /drafts/edit --body-json "$edit" --expect-status 412
printf '%s\n' "$draft" | jq '{name:"checkout_drafts",id:.body.id}' | cell resource documents get --input -
```

`address.city` is now JSON null, `address.zip` stays `"200000"` and `old` disappears. The second edit uses a stale version. Read the latest document and review the changes before submitting a new edit. Adapt the `set` and `remove` path segments to your document.

<a id="ex-data-07"></a>

## EX-DATA-07. Replace a receipt only if the file still matches

[File publication](../../docs/development.md#file-access) · [Receipt stream](src/recipes.rs)

```sh
first=$(cell invoke /receipts --body-json '{}' --json --fail)
condition=$(printf '%s\n' "$first" | jq -c '{if_version:.body.version}')
cell invoke /receipts --body-json "$condition" --expect-status 200
cell invoke /receipts --body-json "$condition" --expect-status 412
echo '{"path":"checkout/receipt.txt"}' | cell resource files stat --input -
```

The first call writes a sample to the shared path unconditionally. Use a fresh project. The replacement returns a new version even for identical bytes. The stale request must leave that second version in place. Change `RECEIPT` and the sample bytes in the handler to try another file. For a lost write response, inspect the file. A stream has no upload ID.

<a id="ex-data-08"></a>
<a id="try-per-account-files"></a>

## EX-DATA-08. Try per-account files

[Direct uploads and recovery](../../docs/development.md#file-upload) · [Local client](upload.py) · [User file handler](src/files.rs)

Use the two accounts from the startup command. The client prints the upload ID before transferring the sample note. Save it to check the result if the connection drops.

```sh
ALICE=5429932f-6d12-4eaf-ae6f-d45b7f02e589
BOB=af294dc6-9a37-49e2-95b8-3361e525493e
cell invoke /files/note.txt --expect-status 401
cell invoke /files/note.txt --user "$ALICE" --expect-status 404
python3 upload.py "$ALICE"
cell invoke /files/note.txt --user "$ALICE" --expect-status 200
cell invoke /files/note.txt --user "$BOB" --expect-status 404
```

Expect `published` and a 14-byte note. Alice reads `Order packed.` and Bob has no such file. Run `python3 upload.py "$ALICE" --status "$UPLOAD_ID"` with the saved UUID to check the original result. The client uses `if_absent`, so a second upload to the same path fails. Change the filename, bytes and content type together for another sample.

### Adapt the transfer to your application

For a transfer, use a signed-in HTTP client and supply both the Cell access secret and the application session. If you use the [JavaScript upload and download methods](../../crates/cell-sdk/js/README.md#upload-and-download-files), keep the private Cell secret on a trusted server that adds it only to requests for this Cell. Keep the upload URL in memory and exclude it from logs. Leave Checkout private because other routes can change shared test data.

1. Generate a UUID and save it as `upload_id`. Send `POST /files` with `action` set to `create_upload`, the UUID, `path` set to `demo.png`, the exact byte `size`, `content_type` set to `image/png` and `if_absent` set to `true`. The example accepts up to 16 MiB. Respect the lower of this limit, the Owner’s file allowance and the deployed streaming response limit. To replace a known version, send `if_version` in place of `if_absent`.
2. If the result contains a URL, PUT the raw bytes to that URL without Cell credentials or cookies. On success, send `POST /files` with `action` set to `complete_upload` and the saved UUID. If you already received a published result, use its receipt.
3. Save the returned version. Fetch `GET /files/demo.png?if_version=<version>` as Alice. Check the length, ETag and `X-File-Version`. With the JavaScript client, pass `query: { if_version: saved.version }` to `download()` and compare `size` and `version` with the upload receipt. The download `etag` is the same version wrapped in double quotes. Bob should still get 404 in a fresh project.

After an uncertain result, send `POST /files` with `action` set to `status` and the same `upload_id`. To abandon an unfinished upload, send `abort_upload` with that UUID. The upload and download operations are excluded from MCP. The host streams a single snapshot directly to the HTTP client.

<a id="ex-data-09"></a>

## EX-DATA-09. Review a schema change and recover its result

[Schema evolution](../../docs/development.md#evolution) · [Plan, apply and status handlers](src/tables.rs)

```sh
plan=$(cell invoke -X POST /tasks/plan --json --fail)
printf '%s\n' "$plan" | jq '.body'
```

Planning initializes a sample row. If the state is `ready`, the change is already in place. For a fresh project, review the proposed `title` to `summary` rename and new integer `priority`. Save the submission ID before applying. Run the next block only if the plan is compatible and you approve these changes to the sample table.

```sh
submission=$(printf '%s\n' "$plan" | jq -ce '.body | select(.state=="planned" and .compatible) | {submission_id,expected_version}') &&
identity=$(printf '%s\n' "$submission" | jq -c '{submission_id}') &&
cell invoke /tasks/apply --body-json "$submission" --expect-status 200
cell invoke /tasks/status --body-json "$identity"
cell invoke -X POST /tasks/plan
```

Expect `ready` for the saved ID and `Ship order` under `summary` on the next plan. If the apply response is lost, run only the status lookup with that ID. For another model, edit the fixed changes and the matching read path in the handler, then review a new plan.

<a id="ex-data-10"></a>

## EX-DATA-10. Inspect a batch and delete only a reviewed version

[Conditional deletion](../../docs/development.md#versioned-delete) · [Local resource commands](../../docs/development.md#local-resource-development)

Run this only in your fresh test project. The example removes its own `jobs/42` entry. The first operation requires an unused key. Stop on any unexpected failure.

```sh
created=$(echo '{"key":"jobs/42","value":"first","if_absent":true}' | cell resource kv set --input - --json)
printf '%s\n' "$created" | jq '{value,version}'
cell resource batch execute --input - <<'JSON'
{"items":[{"resource":"kv","action":"get","body":{"key":"jobs/42"}},
          {"resource":"kv","action":"get","body":{"key":"jobs/missing"}}]}
JSON
```

Check each item. The first has a `result` containing `first`, the second has status 404. A batch reports independent outcomes. Confirm the first version matches the creation result before removing this fixture.

```sh
printf '%s\n' "$created" | jq -ce 'select(.value=="first" and .version) | {key:"jobs/42",if_version:.version}' |
  cell resource kv delete_if_version --input -
```

Expect `deleted` to be true. A 412 means the saved version no longer matches. Read the current key before deciding what to do. If you adapt this to another job, change the key in every call. Keep the original version when checking an uncertain result. An unconditional retry could remove a newer job.
