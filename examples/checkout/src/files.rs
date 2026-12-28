//! Private files owned by the signed-in application user. The browser sends
//! the upload bytes directly to storage and never receives a storage identity.
use super::{invalid, recipes::field};
use cell_sdk::{
    Request, Response,
    resources::{self, Files, Result, UploadOptions, UploadStatus, UploadTicket},
};
use serde_json::{Value, json};

const PREFIX: &str = "checkout/files/";

fn filename(name: &str) -> Result<&str> {
    if name.len() <= 100
        && name
            .as_bytes()
            .first()
            .is_some_and(u8::is_ascii_alphanumeric)
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
    {
        Ok(name)
    } else {
        Err(invalid())
    }
}

fn public_name(path: &str) -> Result<&str> {
    filename(path.strip_prefix(PREFIX).ok_or_else(invalid)?)
}

fn only(input: &Value, fields: &[&str]) -> Result<()> {
    if input
        .as_object()
        .is_some_and(|map| map.keys().all(|key| fields.contains(&key.as_str())))
    {
        Ok(())
    } else {
        Err(invalid())
    }
}

fn status_body(mut status: UploadStatus) -> Result<Value> {
    status.path = public_name(&status.path)?.to_owned();
    if let Some(result) = &mut status.result {
        result.file.path = public_name(&result.file.path)?.to_owned();
    }
    Ok(json!(status))
}

async fn create(files: Files, id: &str, input: &Value) -> Result<Value> {
    only(
        input,
        &[
            "action",
            "upload_id",
            "path",
            "size",
            "content_type",
            "if_absent",
            "if_version",
        ],
    )?;
    let name = filename(field(input, "path")?)?;
    let size = input["size"].as_u64().ok_or_else(invalid)?;
    if size > 16 * 1024 * 1024 {
        return Err(resources::Error {
            status: 413,
            name: "FILE_TOO_LARGE".into(),
            message: "Files are limited to 16 MiB.".into(),
            data: json!({"max_file_bytes":16<<20}),
            ..invalid()
        });
    }
    let content_type = field(input, "content_type")?;
    let if_version = input
        .get("if_version")
        .map(|_| field(input, "if_version"))
        .transpose()?;
    let if_absent = input
        .get("if_absent")
        .map_or(Some(false), Value::as_bool)
        .ok_or_else(invalid)?;
    if (if_version.is_some() && input.get("if_absent").is_some())
        || content_type.len() > 255
        || content_type.trim() != content_type
        || !content_type.bytes().all(|b| (32..=126).contains(&b))
    {
        return Err(invalid());
    }
    let options = UploadOptions {
        size,
        content_type: Some(content_type),
        if_absent,
        if_version,
    };
    let mut ticket = files
        .create_upload(&format!("{PREFIX}{name}"), id, options)
        .await?;
    if let UploadTicket::Published { path, result, .. } = &mut ticket {
        *path = public_name(path)?.to_owned();
        result.file.path = public_name(&result.file.path)?.to_owned();
    }
    Ok(json!(ticket))
}

async fn upload(files: Files, input: &Value) -> Result<Value> {
    let action = field(input, "action")?;
    let id = field(input, "upload_id")?;
    if action == "create_upload" {
        return create(files, id, input).await;
    }
    only(input, &["action", "upload_id"])?;
    if !matches!(action, "status" | "complete_upload" | "abort_upload") {
        return Err(invalid());
    }

    // A UUID alone never authorizes a write. Check the original path in this
    // account and bind the actual mutation to that exact path as well.
    let status = files.status(id).await?;
    public_name(&status.path)?;
    match action {
        "complete_upload" => {
            let mut receipt = files.complete_upload(id, Some(&status.path)).await?;
            receipt.file.path = public_name(&receipt.file.path)?.to_owned();
            Ok(json!(receipt))
        }
        "abort_upload" => status_body(files.abort_upload(id, Some(&status.path)).await?),
        _ => status_body(status),
    }
}

async fn download(files: Files, name: &str, req: &Request) -> Result<Response> {
    let name = filename(name)?;
    let query = req.query_pairs();
    let version = match query.as_slice() {
        [] => None,
        [(key, value)] if key == "if_version" && !value.is_empty() => Some(value.as_str()),
        _ => return Err(invalid()),
    };
    let reader = files
        .read_stream(&format!("{PREFIX}{name}"), version)
        .await?;
    let disposition = match reader.snapshot().content_type.as_str() {
        "image/jpeg" | "image/png" | "image/webp" | "image/gif" => "inline",
        _ => "attachment",
    };
    Ok(reader.into_response()?.with_header(
        "content-disposition",
        format!("{disposition}; filename=\"{name}\""),
    ))
}

pub(super) async fn handle(req: &Request) -> Result<Response> {
    if req.user().is_none() {
        return Err(resources::Error {
            status: 401,
            name: "USER_REQUIRED".into(),
            message: "Sign in before accessing files.".into(),
            ..invalid()
        });
    }
    let files = resources::user()?.files();
    if let Some(name) = req.path().strip_prefix("/files/") {
        return download(files, name, req).await;
    }
    let input = req.json::<Value>().map_err(|_| invalid())?;
    Ok(Response::json(200, &upload(files, &input).await?)
        .with_header("cache-control", "private, no-store"))
}
