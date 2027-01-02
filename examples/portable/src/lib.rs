//! A synchronous WASI 0.2 route with a buffered response.
use cell_sdk::{Request, Response};
use serde_json::json;

fn handle(request: Request) -> Response {
    if request.method().as_str() != "GET" || request.path() != "/greet" {
        return Response::json(404, &json!({"error":"unknown route"}));
    }
    match request.query_param("name").filter(|s| !s.trim().is_empty()) {
        Some(name) => Response::json(200, &json!({"name":name})),
        None => Response::json(400, &json!({"error":"name required"})),
    }
}

cell_sdk::export!(handle);
