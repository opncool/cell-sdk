//! Read a counter with the public WIT contract and no typed storage wrapper.
use cell_sdk::{Request, Response};

#[cfg(target_arch = "wasm32")]
mod bindings {
    wit_bindgen::generate!({world: "application", path: "../../crates/cell-sdk/wit"});
}

#[cfg(target_arch = "wasm32")]
async fn read() -> Response {
    use bindings::cell::platform::resources::{Model, call};
    let get = || call(Model::Kv, "get".into(), r#"{"key":"sample/count"}"#.into());
    let mut reply = get().await;
    if reply.status == 404 {
        // Give a concurrent writer one chance to finish. Never retry a write here.
        cell_sdk::sleep_ms(25).await;
        reply = get().await;
    }
    match reply.status {
        200 => {
            let count = serde_json::from_str::<serde_json::Value>(&reply.json)
                .ok()
                .and_then(|entry| entry["value"].as_i64());
            match count {
                Some(n) => Response::bytes(200, "application/json", format!(r#"{{"count":{n}}}"#)),
                None => error(422, "expected an integer"),
            }
        }
        404 => error(404, "missing counter"),
        _ => error(503, "read failed"),
    }
}

fn error(status: u16, message: &str) -> Response {
    Response::bytes(
        status,
        "application/json",
        serde_json::json!({"error":message}).to_string(),
    )
}

async fn handle(request: Request) -> Response {
    if request.method().as_str() != "GET" || request.path() != "/count" {
        return error(404, "unknown route");
    }
    #[cfg(target_arch = "wasm32")]
    return read().await;
    #[cfg(not(target_arch = "wasm32"))]
    error(503, "run with cell dev")
}

cell_sdk::export!(handle);
