//! Run with cell dev. There are no platform or environment selectors in this component.
mod files;
mod recipes;
mod tables;

use cell_sdk::{
    Request, Response, config,
    resources::{self, Model},
};
use serde_json::{Value, json};

fn settings() -> Result<Value, &'static str> {
    let payment_url = config::require("PAYMENT_URL").map_err(|_| "Missing PAYMENT_URL")?;
    let payment_token = config::require("PAYMENT_TOKEN").map_err(|_| "Missing PAYMENT_TOKEN")?;
    if payment_url.is_empty() {
        return Err("PAYMENT_URL must not be empty");
    }
    if payment_token.is_empty() {
        return Err("PAYMENT_TOKEN must not be empty");
    }
    let timeout_ms = config::get("TIMEOUT_MS", "3000")
        .parse::<u64>()
        .map_err(|_| "TIMEOUT_MS must be an integer")?;
    // Only return non-sensitive presentation settings.
    Ok(
        json!({"banner":config::get("WELCOME_BANNER","Welcome"),"promo_label":config::get("PROMO_LABEL","No current offers"),"timeout_ms":timeout_ms}),
    )
}

struct Inventory;
impl resources::TableModel for Inventory {
    const NAME: &'static str = "inventory";
    fn schema() -> Value {
        json!({"fields":{
          "sku":{"type":"string"},
          "qty":{"type":"integer","required":true},
          "title":{"type":"string"},
          "shop":{"type":"string"}
        },"primary":["sku"]})
    }
}
fn no_total(input: &Value) -> resources::Result<bool> {
    input
        .get("no_total")
        .map_or(Some(true), Value::as_bool)
        .ok_or_else(invalid)
}

fn page_index(input: &Value) -> resources::Result<u64> {
    input
        .get("page_index")
        .map_or(Some(0), Value::as_u64)
        .ok_or_else(invalid)
}

async fn page(handle: &resources::Handle, query: Value, lean: bool) -> resources::Result<Value> {
    if lean {
        Ok(json!(handle.browse(query).await?))
    } else {
        handle.query(query).await
    }
}

async fn views(input: &Value) -> resources::Result<Value> {
    // Product views are independent counters. The store-wide counter keeps
    // its original key and still returns a single atomic running total.
    let key = match input.get("sku") {
        None => "checkout/views".to_owned(),
        Some(_) => {
            let sku = recipes::field(input, "sku")?;
            if sku.len() > 128 || sku.contains('\0') {
                return Err(invalid());
            }
            format!("checkout/views/sku/{sku}")
        }
    };
    resources::kv().incr(&key, 1).await
}

async fn inventory(input: &Value) -> resources::Result<Value> {
    let index = page_index(input)?;
    let lean = no_total(input)?;
    let stock = resources::open_or_create_table::<Inventory>().await?;
    page(
        &stock,
        json!({"pos":{"page_index":index,"page_size":20,"order_by":["sku.asc"]}}),
        lean,
    )
    .await
}

/// The order and stock change form one transaction. A failed availability
/// check must roll back the order that precedes it.
async fn order(interactive: bool) -> resources::Result<Value> {
    let inventory = resources::open_table::<Inventory>().await?;
    let orders = resources::open(Model::Documents, "orders", Some(&json!({}))).await?;
    let order = json!({"collection_id":orders.id(),"value":{"sku":"demo","qty":2}});
    let reserve = json!({"table_id":inventory.id(),"view":inventory.version(),
        "key":{"sku":"demo"},"increment":{"qty":-2},"required":true,
        "filter":[{"field":"qty","op":"gte","value":2}]});
    if interactive {
        let mut tx = resources::Transaction::begin().await?;
        let receipt = tx.step("documents", "insert", order).await?;
        tx.step("tables", "update", reserve).await?;
        tx.commit().await?;
        Ok(receipt)
    } else {
        let result = resources::atomic(&[
            json!({"resource":"documents","action":"insert","body":order}),
            json!({"resource":"tables","action":"update","body":reserve}),
        ])
        .await?;
        Ok(result["items"][0].clone())
    }
}

async fn stream_roundtrip() -> resources::Result<Value> {
    let key = json!({"key":"checkout/sample"});
    let mut writer = resources::write_stream(Model::Capacity, key.clone()).await?;
    let chunk = vec![1; 65536];
    for _ in 0..16 {
        writer.send(&chunk).await?;
    }
    writer.finish().await?;
    let mut reader = resources::read_stream(Model::Capacity, key).await?;
    let mut bytes = 0;
    let mut valid = true;
    while let Some(part) = reader.next_chunk().await? {
        valid &= part.iter().all(|&b| b == 1);
        bytes += part.len();
    }
    Ok(json!({"bytes":bytes,"valid":valid}))
}

fn invalid() -> resources::Error {
    resources::Error {
        status: 400,
        name: "INVALID_REQUEST".into(),
        message: "Invalid checkout example input".into(),
        data: Value::Null,
        request_id: String::new(),
    }
}

async fn handle(req: Request) -> Response {
    let failure = |status, name: &str, message: &str| {
        Response::json(
            status,
            &json!({"name":name,"message":message,"data":null,
            "request_id":req.request_id()}),
        )
    };
    let download = req.path().starts_with("/files/");
    if req.method().as_str()
        != if req.path() == "/" || download {
            "GET"
        } else {
            "POST"
        }
    {
        return failure(
            405,
            "METHOD_NOT_ALLOWED",
            "Use GET for settings and file downloads, POST for other requests.",
        );
    }
    if req.path() == "/files" || download {
        return files::handle(&req)
            .await
            .unwrap_or_else(|error| resource_error(&req, error));
    }
    let input = if req.body().is_empty() {
        json!({})
    } else if let Ok(object @ Value::Object(_)) = req.json::<Value>() {
        object
    } else {
        return failure(400, "INVALID_REQUEST", "Expected a JSON object.");
    };
    let result = match req.path() {
        "/orders/seed" | "/orders/report" | "/orders/reserve" | "/tasks/plan" | "/tasks/apply"
        | "/tasks/status" => tables::handle(req.path(), input).await,
        "/offers" | "/snapshots" | "/snapshots/next" | "/drafts" | "/drafts/edit" | "/receipts" => {
            recipes::handle(req.path(), input).await
        }
        "/order" => order(false).await,
        "/order/transaction" => order(true).await,
        "/stream" => stream_roundtrip().await,
        "/views" => views(&input).await,
        "/inventory" => inventory(&input).await,
        "/" => {
            return match settings() {
                Ok(options) => Response::json(200, &options),
                Err(message) => failure(422, "INVALID_CONFIGURATION", message),
            };
        }
        _ => return failure(404, "NOT_FOUND", "Unknown checkout path."),
    };
    match result {
        Ok(value) => Response::json(200, &value),
        Err(error) => resource_error(&req, error),
    }
}

fn resource_error(req: &Request, error: resources::Error) -> Response {
    let message = match error.name.as_str() {
        "USER_REQUIRED" => "Sign in before accessing files.",
        "FILE_TOO_LARGE" => "Use a smaller file within the effective upload limit.",
        "FILE_QUOTA_EXCEEDED" => "The file allowance has been reached.",
        "FILE_BUDGET_CHANGED" | "FILE_USAGE_UNAVAILABLE" => {
            "Check the original upload before trying again."
        }
        "INVALID_REQUEST" => "Check the request fields against the operation schema.",
        "VERSION_CONFLICT" => "Read the current version before editing again.",
        "CONDITION_FAILED" => "The stock condition failed. No order was placed.",
        "CONFLICT" if req.path() == "/files" => "Check the original upload state before retrying.",
        "CONFLICT" => "Check the order number before retrying.",
        _ => "Check the resource state and request ID before retrying.",
    };
    // Only pass structured recovery fields. A storage error may contain
    // internal path or diagnostic information unrelated to this caller.
    let mut data = Value::Null;
    if req.path() == "/files" || req.path().starts_with("/files/") {
        if error.name == "VERSION_CONFLICT" {
            data = json!({"current_version":error.data["current_version"]});
        } else if error.name == "FILE_TOO_LARGE"
            && let Some(limit) = error.data["max_file_bytes"].as_u64()
        {
            data = json!({"max_file_bytes":limit});
        } else if error.name == "FILE_QUOTA_EXCEEDED"
            && let Some(
                quota @ ("monthly_file_uploads"
                | "monthly_file_upload_bytes"
                | "max_file_count"
                | "max_file_storage_bytes"),
            ) = error.data["quota"].as_str()
        {
            data = json!({"quota":quota});
        }
    }
    let retry = error.data["retry_after_secs"].as_u64();
    if let Some(seconds) = retry {
        data["retry_after_secs"] = json!(seconds);
    }
    let response=Response::json(
        if error.status == 0 { 502 } else { error.status },
        &json!({"name":error.name,"message":message,"data":data,
                    "request_id":req.request_id(),
                    "storage_request_id":(!error.request_id.is_empty()).then_some(error.request_id)}),
    ).with_header("cache-control","no-store");
    if let Some(seconds) = retry {
        response.with_header("retry-after", seconds.to_string())
    } else {
        response
    }
}
cell_sdk::export!(handle);
