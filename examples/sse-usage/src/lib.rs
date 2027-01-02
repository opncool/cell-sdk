//! Forward a synthetic event feed from a configured source. The caller can
//! select a fixture by name, never a host, port, credential or arbitrary URL.
use cell_sdk::{
    Method, Request, Response,
    http::{self, OutboundRequest},
};

async fn handle(req: Request) -> Response {
    if req.method() != &Method::Get {
        return Response::text(405, "Expected GET");
    }
    if req.path() == "/health" {
        return Response::text(200, "ok");
    }
    if !matches!(req.path(), "/observe" | "/forward") {
        return Response::text(404, "Unknown path");
    }
    let fixture = req
        .query_param("fixture")
        .unwrap_or_else(|| "sample".into());
    if fixture.is_empty()
        || fixture.len() > 64
        || !fixture
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-')
    {
        return Response::text(400, "Invalid fixture name");
    }
    let source = std::env::var("SSE_SOURCE").unwrap_or_default();
    if source.is_empty() {
        return Response::text(503, "Configure SSE_SOURCE for the synthetic feed");
    }
    let url = format!("{}/{}", source.trim_end_matches('/'), fixture);
    let request = OutboundRequest::get(url).header("accept", "text/event-stream");
    let Ok(stream) = http::send_stream(request).await else {
        return Response::text(502, "Feed unavailable");
    };
    if req.path() == "/forward" || stream.status() != 200 {
        return stream.forward(&["content-type", "content-encoding", "cache-control"]);
    }
    stream
        .observe_sse(&["cache-control"])
        .unwrap_or_else(|_| Response::text(502, "Expected an unread, uncompressed event stream"))
}

cell_sdk::export!(handle);
