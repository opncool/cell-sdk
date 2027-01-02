//! Rust guest SDK for Cell HTTP components built for `wasm32-wasip2`.
//!
//! # Default WASI 0.3 (`p3`) Async Contract
//!
//! By default (`features = ["json", "p3"]`), `cell-sdk` targets `wasi:http/handler@0.3.0`
//! with `wasip3 = "=0.9.0"`. Export one asynchronous request handler.
//!
//! ```rust
//! use cell_sdk::{Request, Response};
//!
//! async fn handle(req: Request) -> Response {
//!     Response::text(200, format!("path={}", req.path()))
//! }
//!
//! # #[cfg(feature = "p3")]
//! cell_sdk::export!(handle);
//! ```
//!
//! Use [`http::send`] or [`http::send_all`] for buffered responses. On P3,
//! `http::send_stream(request).await?.forward(&["content-type"])` transfers
//! the upstream body directly and returns only the selected headers.
//!
//! # Stateless Coding Contract (`ephemeral` & `shared` Modes)
//!
//! Use the default async P3 handler. Declare `"shared_safe": true` in `cell.json`
//! after verifying concurrent requests from distinct users and Workspaces.
//! The runtime starts with fresh instances and may share one instance
//! across concurrent requests during slow outbound I/O or high concurrency.
//! When the field is absent or false, review existing code and refactor to isolate
//! request state before enabling sharing. Keep it false and document why if the
//! component requires P2 or cannot safely share. Avoid holding locks across `.await`.
//!
//! Keep user data, credentials and request state out of globals and thread-locals.
//! Read instance configuration with [`config::get`] or [`config::require`].
//! Treat incoming request data as untrusted. In P3 use the SDK's asynchronous
//! primitives such as `cell_sdk::sleep_ms` so the runtime can resume the handler.
//!
//! # WASI 0.2 (`p2`) Target
//!
//! Managed resource handles and native file forwarding require P3 with
//! the `json` feature. P2 handlers return buffered responses.
//!
//! Synchronous cells targeting `wasi:http/proxy@0.2` can opt into `p2` via
//! `default-features = false, features = ["json", "p2"]` when this standard target is required.
//!
//! ```rust
//! use cell_sdk::{Request, Response};
//!
//! fn handle(req: Request) -> Response {
//!     Response::text(200, format!("path={}", req.path()))
//! }
//!
//! # #[cfg(feature = "p2")]
//! cell_sdk::export!(handle);
//! ```

#[cfg(all(feature = "p2", feature = "p3"))]
compile_error!(
    "features `p2` and `p3` are mutually exclusive; select `default-features = false, features = [\"json\", \"p2\"]` for WASI 0.2 cells"
);

#[cfg(not(any(feature = "p2", feature = "p3", feature = "sse-callback")))]
compile_error!("enable p3, p2, or sse-callback");

#[cfg(feature = "sse-callback")]
pub mod observer;

#[cfg(any(feature = "p2", feature = "p3"))]
mod headers;
#[cfg(any(feature = "p2", feature = "p3"))]
pub mod http;
#[cfg(any(feature = "p2", feature = "p3"))]
mod request;
#[cfg(any(feature = "p2", feature = "p3"))]
mod response;

#[cfg(all(target_arch = "wasm32", feature = "p2"))]
mod wasi_bridge;
#[cfg(all(target_arch = "wasm32", feature = "p3"))]
mod wasi_p3_bridge;

#[cfg(any(feature = "p2", feature = "p3"))]
pub use headers::Headers;
#[cfg(any(feature = "p2", feature = "p3"))]
pub use request::{Method, Request, User};
#[cfg(any(feature = "p2", feature = "p3"))]
pub use response::{IntoResponse, Response};

#[cfg(all(target_arch = "wasm32", feature = "p2"))]
#[doc(hidden)]
pub use wasip2 as __wasip2;

#[cfg(all(target_arch = "wasm32", feature = "p3"))]
#[doc(hidden)]
pub use wasip3 as __wasip3;

/// Suspend the current async task for `ms` milliseconds.
///
/// Prefer this over `std::thread::sleep` (which blocks concurrent requests) and over
/// `std::future::pending()`.
#[cfg(feature = "p3")]
pub async fn sleep_ms(ms: u64) {
    #[cfg(target_arch = "wasm32")]
    {
        let ns = ms.saturating_mul(1_000_000);
        wasip3::clocks::monotonic_clock::wait_for(ns).await;
    }

    #[cfg(not(target_arch = "wasm32"))]
    {
        if ms > 0 {
            std::thread::sleep(std::time::Duration::from_millis(ms));
        }
    }
}

#[doc(hidden)]
pub mod __internal {
    #[cfg(all(target_arch = "wasm32", feature = "p2"))]
    pub use crate::wasi_bridge::handle_incoming;

    #[cfg(all(target_arch = "wasm32", feature = "p3"))]
    pub use crate::wasi_p3_bridge::handle_incoming_p3;

    #[cfg(all(not(target_arch = "wasm32"), feature = "p2"))]
    pub fn assert_handler_signature<F, R>(_handler: F)
    where
        F: FnOnce(crate::Request) -> R,
        R: crate::IntoResponse,
    {
    }

    #[cfg(all(not(target_arch = "wasm32"), feature = "p3"))]
    pub fn assert_async_handler_signature<F, Fut, R>(_handler: F)
    where
        F: FnOnce(crate::Request) -> Fut,
        Fut: std::future::Future<Output = R>,
        R: crate::IntoResponse,
    {
    }
}

/// Export an async Rust function `async fn(Request) -> impl IntoResponse` as a WASI 0.3
/// (`wasi:http/handler@0.3.0`) component.
#[cfg(feature = "p3")]
#[macro_export]
macro_rules! export {
    ($handler:path) => {
        #[cfg(target_arch = "wasm32")]
        const _: () = {
            struct __CellGuest;

            impl $crate::__wasip3::exports::http::handler::Guest for __CellGuest {
                async fn handle(
                    request: $crate::__wasip3::http::types::Request,
                ) -> ::core::result::Result<
                    $crate::__wasip3::http::types::Response,
                    $crate::__wasip3::http::types::ErrorCode,
                > {
                    $crate::__internal::handle_incoming_p3(request, $handler).await
                }
            }

            $crate::__wasip3::http::service::export!(
                __CellGuest with_types_in $crate::__wasip3
            );
        };

        #[cfg(not(target_arch = "wasm32"))]
        const _: fn() = || {
            $crate::__internal::assert_async_handler_signature($handler);
        };
    };
}

/// Export a synchronous Rust function `fn(Request) -> impl IntoResponse` as a legacy WASI 0.2
/// (`wasi:http/proxy@0.2`) component.
#[cfg(feature = "p2")]
#[macro_export]
macro_rules! export {
    ($handler:path) => {
        #[cfg(target_arch = "wasm32")]
        const _: () = {
            struct __CellGuest;

            impl $crate::__wasip2::exports::http::incoming_handler::Guest for __CellGuest {
                fn handle(
                    request: $crate::__wasip2::http::types::IncomingRequest,
                    response_out: $crate::__wasip2::http::types::ResponseOutparam,
                ) {
                    $crate::__internal::handle_incoming(request, response_out, $handler);
                }
            }

            $crate::__wasip2::http::proxy::export!(
                __CellGuest with_types_in $crate::__wasip2
            );
        };

        #[cfg(not(target_arch = "wasm32"))]
        const _: fn() = || {
            $crate::__internal::assert_handler_signature($handler);
        };
    };
}

pub mod config;
#[cfg(all(target_arch = "wasm32", feature = "p3", feature = "json"))]
mod bindings {
    wit_bindgen::generate!({world:"application",path:"wit"});
}
#[cfg(all(feature = "p3", feature = "json"))]
pub mod postgres;
#[cfg(all(feature = "p3", feature = "json"))]
pub mod resources;
