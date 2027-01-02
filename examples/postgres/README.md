# Use your own PostgreSQL inventory

[Example index](../README.md) · [PostgreSQL guide](../../docs/development.md#external-postgres) · [Handler](src/lib.rs) · [API](_cell/openapi.json)

Use the matching Cell SDK and CLI. Run this example privately with `cell dev` and two disposable PostgreSQL databases. It needs no cloud account. The reservation changes the current database. The archive stays read-only. Hosted access is [off by default](../../docs/development.md#external-postgres).

## Set up two small catalogs

In a database client, check the target host and database with `SELECT current_database(), inet_server_addr()`. As the fixture owner, create the table in each empty database.

```sql
CREATE TABLE product (
    id integer PRIMARY KEY,
    name text NOT NULL,
    stock integer NOT NULL CHECK (stock >= 0)
);
```

Insert one row per database.

| Database | Setup statement | Application role |
| --- | --- | --- |
| Current | `INSERT INTO product VALUES (1, 'pen', 5)` | SELECT on product and UPDATE on stock |
| Archive | `INSERT INTO product VALUES (1, 'pencil', 9)` | SELECT on product |

In a fresh copy of `examples/postgres`, create a private, untracked `.env`. Set `DATABASE_URL` to the current database URL and `ARCHIVE_URL` to the archive database URL. Put one assignment on each line. See [connection settings](../../docs/development.md#external-postgres) for the accepted format. Keep credentials out of commands and `cell.json`. Run the following in that directory.

```sh
cell dev --no-watch --env-file .env
```

Use a second terminal in the same directory for the examples. To switch databases, stop the session, update the relevant key and restart. For your own schema, change the selected columns and the Rust `Product` fields together.

<a id="ex-pg-01"></a>
## EX-PG-01 · Compare catalogs by key

```sh
cell invoke /catalog --expect-status 200 --json
```

The `current` array starts with pen and the `archive` array starts with pencil. Each lists up to 20 items. Check both rows with `SELECT id, name, stock FROM product ORDER BY id` in the corresponding databases. If either key is missing, expect 503. Check the key names, source and local permissions before trying the read again.

<a id="ex-pg-02"></a>
## EX-PG-02 · Reserve only when stock is available

Start with the untouched five units. Run each write once.

```sh
cell invoke /item -q id=1 --expect-status 200 --json
cell invoke /item -q id=999 --expect-status 404 --json
cell invoke /reserve --body-json '{"id":1,"qty":2}' --expect-status 200 --json
cell invoke /reserve --body-json '{"id":1,"qty":4}' --expect-status 200 --json
```

The first write reports `{"affected":1}` and the second reports `{"affected":0}`. Check `SELECT stock FROM product WHERE id = 1` independently. Expect 3 in the current database and 9 in the archive. A nonpositive quantity returns 400.

The condition and update run in one statement. **Repeating an accepted reservation can charge stock twice.** On a lost response or `OUTCOME_UNKNOWN`, stop and reconcile the change in the database. A real ordering service needs a unique reservation ID and a durable receipt for each write.

<a id="ex-pg-03"></a>
## EX-PG-03 · Observe reuse and recovery

```sh
cell invoke /session --expect-status 200 --json
cell invoke /session --expect-status 200 --json
```

On an uninterrupted idle local system, expect the same backend PID twice. In the current database, check the observed PID against `SELECT pid, state FROM pg_stat_activity WHERE datname = current_database()`. PostgreSQL can replace the session after cancellation, rotation or idle expiry. Keep this diagnostic private.

To test a blocked read in the disposable current database, start a transaction as the fixture owner in a separate database client. Run `SET LOCAL idle_in_transaction_session_timeout = '20s'` and `LOCK TABLE product IN ACCESS EXCLUSIVE MODE`. Call `cell invoke /item -q id=1` and interrupt the waiting client. Run `ROLLBACK` in the locking session promptly. The next read should return the product and no connection should remain idle in a transaction. Canceling a client alone cannot establish a write's outcome.

Stop the dev session with Ctrl-C. Run `cell pack` to build the local archive. Inspect its members before sharing. Keep `.env` and private session files local.
