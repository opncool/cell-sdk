//! Private local fixture. Each call resolves only the keys that it needs.
use cell_sdk::{Request, Response, postgres};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

#[derive(Deserialize, Serialize)]
struct Product {
    id: i32,
    name: String,
    stock: i32,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Reservation {
    id: i32,
    qty: i32,
}

async fn catalog(key: &str) -> postgres::Result<Vec<Product>> {
    postgres::connect(key)?
        .query(
            "SELECT id, name, stock FROM product ORDER BY id LIMIT 20",
            &[],
        )
        .await
}

fn error(status: u16, name: &str) -> Response {
    Response::json(status, &json!({ "name": name }))
}

async fn route(request: Request) -> postgres::Result<Response> {
    match (request.method().as_str(), request.path()) {
        ("GET", "/catalog") => {
            let current = catalog("DATABASE_URL").await?;
            let archive = catalog("ARCHIVE_URL").await?;
            Ok(Response::json(
                200,
                &json!({"current":current, "archive":archive}),
            ))
        }
        ("GET", "/item") => {
            let Some(id) = request
                .query_param("id")
                .and_then(|s| s.parse::<i32>().ok())
                .filter(|i| *i > 0)
            else {
                return Ok(error(400, "INVALID_ID"));
            };
            let db = postgres::connect("DATABASE_URL")?;
            let found: Option<Product> = db
                .query_optional("SELECT id, name, stock FROM product WHERE id = $1", &[&id])
                .await?;
            Ok(match found {
                Some(item) => Response::json(200, &item),
                None => error(404, "NO_PRODUCT"),
            })
        }
        ("POST", "/reserve") => {
            let Ok(input) = request.json::<Reservation>() else {
                return Ok(error(400, "INVALID_ORDER"));
            };
            if input.id <= 0 || input.qty <= 0 {
                return Ok(error(400, "INVALID_ORDER"));
            }
            // This statement is atomic. Replaying it would reserve stock twice.
            let affected = postgres::connect("DATABASE_URL")?
                .execute(
                    "UPDATE product SET stock = stock - $1 WHERE id = $2 AND stock >= $1",
                    &[&input.qty, &input.id],
                )
                .await?;
            Ok(Response::json(200, &json!({"affected":affected})))
        }
        ("GET", "/session") => {
            // For observing reuse in this private local example only.
            let row: Value = postgres::connect("DATABASE_URL")?
                .query_one("SELECT pg_backend_pid() AS pid", &[])
                .await?;
            Ok(Response::json(200, &row))
        }
        _ => Ok(error(404, "NOT_FOUND")),
    }
}

async fn handle(request: Request) -> Response {
    let request_id = request.request_id().unwrap_or_default().to_owned();
    route(request).await.unwrap_or_else(|err| {
        let id = if err.request_id.is_empty() {
            request_id
        } else {
            err.request_id
        };
        Response::json(503, &json!({"name":err.name,"request_id":id}))
    })
}

cell_sdk::export!(handle);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reject_invalid_quantity_types_and_unknown_fields() {
        for body in [r#"{"id":1,"qty":"2"}"#, r#"{"id":1,"qty":1,"sql":"x"}"#] {
            assert!(serde_json::from_str::<Reservation>(body).is_err());
        }
    }
}
