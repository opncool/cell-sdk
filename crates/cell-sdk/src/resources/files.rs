//! File handles keep the caller's verified scope for the whole operation.
use super::{
    DataScope, Error, Model, Reader, Result, Writer, conditional, decode, listing, read_stream,
    write_stream,
};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::{Value, json};

#[derive(Clone, Copy)]
pub struct Files(pub(super) DataScope);

pub fn files() -> Files {
    Files(DataScope::Space)
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub struct FileInfo {
    pub path: String,
    pub size: u64,
    pub content_type: String,
    pub version: String,
    pub created_at: i64,
    pub updated_at: i64,
}

/// A directory prefix ends in a slash. Use the page's next cursor unchanged.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(untagged, deny_unknown_fields)]
pub enum FileEntry {
    Prefix { prefix: String },
    File(FileInfo),
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct FilePage {
    pub items: Vec<FileEntry>,
    pub next: Option<String>,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
pub struct DeleteReceipt {
    pub deleted: bool,
}

#[derive(Clone, Debug, Default)]
pub struct FileWriteOptions<'a> {
    pub size: Option<u64>,
    pub content_type: Option<&'a str>,
    pub if_absent: bool,
    pub if_version: Option<&'a str>,
}

/// The byte length is mandatory for a direct PUT, including an empty file.
#[derive(Clone, Debug)]
pub struct UploadOptions<'a> {
    pub size: u64,
    pub content_type: Option<&'a str>,
    pub if_absent: bool,
    pub if_version: Option<&'a str>,
}

impl UploadOptions<'_> {
    pub fn new(size: u64) -> Self {
        Self {
            size,
            content_type: None,
            if_absent: false,
            if_version: None,
        }
    }

    fn arguments(self, path: &str, upload_id: &str) -> Result<Value> {
        if self.size > 16 * 1024 * 1024 || upload_id.is_empty() {
            return Err(Error::local("INVALID_REQUEST"));
        }
        let mut body = FileWriteOptions {
            size: Some(self.size),
            content_type: self.content_type,
            if_absent: self.if_absent,
            if_version: self.if_version,
        }
        .arguments(path)?;
        body["upload_id"] = upload_id.into();
        Ok(body)
    }
}

impl FileWriteOptions<'_> {
    fn arguments(self, path: &str) -> Result<Value> {
        if (self.if_absent && self.if_version.is_some()) || self.if_version == Some("") {
            return Err(Error::local("INVALID_REQUEST"));
        }
        let mut body = conditional(json!({"path":path}), self.if_version);
        if let Some(size) = self.size {
            body["size"] = size.into();
        }
        if let Some(content_type) = self.content_type {
            body["content_type"] = content_type.into();
        }
        if self.if_absent {
            body["if_absent"] = true.into();
        }
        Ok(body)
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub struct UploadReceipt {
    pub upload_id: String,
    #[serde(flatten)]
    pub file: FileInfo,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum UploadState {
    Uploading,
    Published,
    Aborted,
    Expired,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct UploadStatus {
    pub upload_id: String,
    pub path: String,
    pub state: UploadState,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<UploadReceipt>,
}

/// A ready URL authorizes a PUT. Send it only to the authorized uploader.
/// A published ticket is the original receipt and never issues a new URL.
#[derive(Deserialize, Serialize)]
#[serde(untagged, deny_unknown_fields)]
pub enum UploadTicket {
    Ready {
        upload_id: String,
        url: String,
        expires_at: i64,
    },
    Published {
        upload_id: String,
        path: String,
        state: UploadState,
        result: UploadReceipt,
    },
}

impl std::fmt::Debug for UploadTicket {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Ready {
                upload_id,
                expires_at,
                ..
            } => f
                .debug_struct("Ready")
                .field("upload_id", upload_id)
                .field("expires_at", expires_at)
                .finish_non_exhaustive(),
            Self::Published { result, .. } => f.debug_tuple("Published").field(result).finish(),
        }
    }
}

/// Metadata from the same read as the bytes, never a second stat call.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FileSnapshot {
    pub size: u64,
    pub content_type: String,
    pub etag: String,
    pub version: String,
}

pub struct FileReader {
    source: Reader,
    snapshot: FileSnapshot,
    started: bool,
}

impl FileReader {
    pub fn snapshot(&self) -> &FileSnapshot {
        &self.snapshot
    }

    pub async fn next_chunk(&mut self) -> Result<Option<Vec<u8>>> {
        self.started = true;
        self.source.next_chunk().await
    }

    /// Transfer an unread file to the P3 host. Dropping or replacing the
    /// response before returning it cancels the download.
    pub fn into_response(self) -> Result<crate::Response> {
        if self.started {
            return Err(Error::local("STREAM_ALREADY_READ"));
        }
        let mut response = crate::Response::new(200)
            .with_header("content-type", self.snapshot.content_type)
            .with_header("content-length", self.snapshot.size.to_string())
            .with_header("etag", self.snapshot.etag)
            .with_header("x-file-version", self.snapshot.version)
            .with_header("x-content-type-options", "nosniff")
            .with_header("cache-control", "private, no-store")
            .with_header("content-disposition", "attachment")
            .with_header("content-security-policy", "sandbox")
            .with_header(
                "access-control-expose-headers",
                "etag, x-file-version, content-disposition",
            );
        response.body = crate::response::Body::File(self.source);
        Ok(response)
    }
}

pub struct FileWriter(Writer);

impl FileWriter {
    pub async fn send(&mut self, bytes: &[u8]) -> Result<()> {
        self.0.send(bytes).await
    }

    pub async fn finish(self) -> Result<FileInfo> {
        decode(self.0.finish().await?)
    }
}

impl Files {
    async fn call<T: DeserializeOwned>(self, action: &str, body: Value) -> Result<T> {
        decode(self.0.call(Model::Files, action, body).await?)
    }

    pub async fn stat(self, path: &str) -> Result<FileInfo> {
        self.call("stat", json!({"path":path})).await
    }

    pub async fn list(self, prefix: &str, after: Option<&str>, page_size: u64) -> Result<FilePage> {
        self.call("list", listing(prefix, after, page_size)).await
    }

    pub async fn list_dir(
        self,
        prefix: &str,
        after: Option<&str>,
        page_size: u64,
    ) -> Result<FilePage> {
        let mut params = listing(prefix, after, page_size);
        params["delimiter"] = "/".into();
        self.call("list", params).await
    }

    pub async fn delete(self, path: &str) -> Result<DeleteReceipt> {
        self.call("delete", json!({"path":path})).await
    }

    pub async fn delete_if_version(self, path: &str, version: &str) -> Result<DeleteReceipt> {
        self.call(
            "delete_if_version",
            json!({"path":path,"if_version":version}),
        )
        .await
    }

    pub async fn create_upload(
        self,
        path: &str,
        upload_id: &str,
        options: UploadOptions<'_>,
    ) -> Result<UploadTicket> {
        self.call("create_upload", options.arguments(path, upload_id)?)
            .await
    }

    pub async fn status(self, upload_id: &str) -> Result<UploadStatus> {
        self.call("status", json!({"upload_id":upload_id})).await
    }

    /// Bind publication to the intended path when the application restricts access by prefix.
    pub async fn complete_upload(
        self,
        upload_id: &str,
        path: Option<&str>,
    ) -> Result<UploadReceipt> {
        self.call("complete_upload", upload_target(upload_id, path))
            .await
    }

    pub async fn abort_upload(self, upload_id: &str, path: Option<&str>) -> Result<UploadStatus> {
        self.call("abort_upload", upload_target(upload_id, path))
            .await
    }

    pub async fn write_stream(
        self,
        path: &str,
        options: FileWriteOptions<'_>,
    ) -> Result<FileWriter> {
        write_stream(Model::Files, self.0.arguments(options.arguments(path)?))
            .await
            .map(FileWriter)
    }

    pub async fn read_stream(self, path: &str, if_version: Option<&str>) -> Result<FileReader> {
        let source = read_stream(
            Model::Files,
            self.0
                .arguments(conditional(json!({"path":path}), if_version)),
        )
        .await?;
        let snapshot = source
            .file_snapshot()
            .ok_or_else(|| Error::local("INVALID_RESOURCE_RESPONSE"))?;
        Ok(FileReader {
            source,
            snapshot,
            started: false,
        })
    }
}

fn upload_target(upload_id: &str, path: Option<&str>) -> Value {
    let mut body = json!({"upload_id":upload_id});
    if let Some(path) = path {
        body["path"] = path.into();
    }
    body
}

#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests {
    use super::*;

    #[test]
    fn file_options_keep_absence_distinct_from_zero_and_guard_publication() {
        assert_eq!(
            FileWriteOptions::default().arguments("a").unwrap(),
            json!({"path":"a"})
        );
        let create = UploadOptions {
            if_absent: true,
            content_type: Some("image/png"),
            ..UploadOptions::new(0)
        };
        assert_eq!(
            create.clone().arguments("a", "id").unwrap(),
            json!({
                "upload_id":"id", "path":"a", "size":0, "content_type":"image/png", "if_absent":true
            })
        );
        assert!(
            UploadOptions {
                if_version: Some("v"),
                ..create
            }
            .arguments("a", "id")
            .is_err()
        );
        assert!(
            UploadOptions::new(16 * 1024 * 1024 + 1)
                .arguments("a", "id")
                .is_err()
        );
        assert_eq!(upload_target("id", None), json!({"upload_id":"id"}));
        assert_eq!(
            upload_target("id", Some("a")),
            json!({"upload_id":"id","path":"a"})
        );
        let replace = FileWriteOptions {
            if_version: Some("v"),
            size: Some(0),
            ..Default::default()
        };
        assert_eq!(
            replace.arguments("a").unwrap(),
            json!({"path":"a","size":0,"if_version":"v"})
        );
    }

    #[test]
    fn receipts_keep_the_wire_shape_and_debug_output_hides_the_url() {
        let ready: UploadTicket =
            decode(json!({"upload_id":"id","url":"private-capability","expires_at":42})).unwrap();
        assert!(!format!("{ready:?}").contains("private-capability"));
        let file = json!({"path":"a","version":"v","size":0,"content_type":"text/plain","created_at":1,"updated_at":2});
        let mut result = file.clone();
        result["upload_id"] = "id".into();
        let published = json!({"upload_id":"id","path":"a","state":"published","result":result});
        let ticket: UploadTicket = decode(published.clone()).unwrap();
        assert!(matches!(ticket, UploadTicket::Published { .. }));
        assert_eq!(json!(ticket), published);
        let page: FilePage = decode(json!({"items":[file,{"prefix":"b/"}],"next":"b/"})).unwrap();
        assert!(matches!(page.items[0], FileEntry::File(_)));
        assert!(matches!(&page.items[1], FileEntry::Prefix{prefix} if prefix=="b/"));
        assert_eq!(page.next.as_deref(), Some("b/"));
    }

    #[test]
    fn file_response_owns_the_reader_and_refuses_partial_forwarding() {
        let reader = |started| FileReader {
            source: Reader {},
            snapshot: FileSnapshot {
                size: 4,
                content_type: "image/png".into(),
                version: "v".into(),
                etag: "\"v\"".into(),
            },
            started,
        };
        let response = reader(false).into_response().unwrap();
        assert!(response.is_streaming());
        assert!(response.body().is_empty());
        assert_eq!(response.headers().get("content-length"), Some("4"));
        assert_eq!(response.headers().get("x-file-version"), Some("v"));
        assert_eq!(response.headers().get("etag"), Some("\"v\""));
        let replaced = response.with_body(b"new".to_vec());
        assert!(!replaced.is_streaming());
        for key in ["content-length", "etag", "x-file-version"] {
            assert!(replaced.headers().get(key).is_none());
        }
        assert_eq!(
            reader(true).into_response().unwrap_err().name,
            "STREAM_ALREADY_READ"
        );
    }
}
