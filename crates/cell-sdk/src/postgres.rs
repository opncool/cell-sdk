//! Single statements against an application-owned PostgreSQL database.
//!
//! Pass a configuration **key** to [`connect`]. Resolve it again on each
//! invocation. Bind values as `$1`, `$2`, etc. Only the host manages sockets.
//!
//! The encoded parameter array plus 64 bytes and 6 bytes per parameter
//! must fit in 1 MiB. Each operation allows 8,192 JSON structural characters
//! across that array and another 8,192 across the returned JSON/JSONB fields.
//! Count opening brackets, opening braces and commas outside strings.
//!
//! A missing, oversized or undecodable result does not prove a write rolled
//! back. Reconcile uncertain writes using a business key before trying again.

#[cfg(target_arch = "wasm32")]
use crate::bindings::cell::platform::postgres as host;
use serde::de::DeserializeOwned;
use serde_json::Value;

/// A host failure or an SDK binding, cardinality or decoding error.
#[derive(Debug, Clone)]
pub struct Error {
    pub name: String,
    pub message: String,
    /// Empty for errors detected in the guest.
    pub request_id: String,
}

impl Error {
    fn local(name: &str, message: &str) -> Self {
        Self {
            name: name.into(),
            message: message.into(),
            request_id: String::new(),
        }
    }

    fn decode() -> Self {
        Self::local("PG_DECODE", "Cannot decode the PostgreSQL result")
    }

    fn param() -> Self {
        Self::local("PG_PARAM", "Unsupported PostgreSQL parameter")
    }
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.name, self.message)
    }
}

impl std::error::Error for Error {}

#[cfg(target_arch = "wasm32")]
impl From<host::Failure> for Error {
    fn from(failure: host::Failure) -> Self {
        Self {
            name: failure.name,
            message: failure.message,
            request_id: failure.request_id,
        }
    }
}

pub type Result<T> = std::result::Result<T, Error>;

/// A bound value. Use `Option<T>` for nullable fields, strings for UUIDs,
/// and `serde_json::Value` for JSON. SQL types are inferred by PostgreSQL.
pub trait Param: Sync {
    #[doc(hidden)]
    fn encode(&self) -> Result<Value>;
}

macro_rules! params {
    ($($ty:ty),*) => {$(
        impl Param for $ty {
            fn encode(&self) -> Result<Value> {
                Ok(Value::from(self.clone()))
            }
        }
    )*};
}
params!(bool, i8, i16, i32, i64, u8, u16, u32, String, &str, Value);

impl Param for u64 {
    fn encode(&self) -> Result<Value> {
        i64::try_from(*self)
            .map(Value::from)
            .map_err(|_| Error::param())
    }
}

impl Param for f64 {
    fn encode(&self) -> Result<Value> {
        serde_json::Number::from_f64(*self)
            .map(Value::Number)
            .ok_or_else(Error::param)
    }
}
impl Param for f32 {
    fn encode(&self) -> Result<Value> {
        f64::from(*self).encode()
    }
}
impl<T: Param> Param for Option<T> {
    fn encode(&self) -> Result<Value> {
        self.as_ref().map_or(Ok(Value::Null), Param::encode)
    }
}

fn bindings(params: &[&dyn Param]) -> Result<String> {
    if params.len() > 128 {
        return Err(Error::local("PG_LIMIT", "Too many PostgreSQL parameters"));
    }
    let values = params
        .iter()
        .map(|param| param.encode())
        .collect::<Result<Vec<_>>>()?;
    serde_json::to_string(&values).map_err(|_| Error::param())
}

/// A logical handle scoped to the current invocation.
pub struct Database(u64);

/// Look up a Secret by key. The first statement borrows a connection.
pub fn connect(key: &str) -> Result<Database> {
    #[cfg(target_arch = "wasm32")]
    return host::connect(key).map(Database).map_err(Error::from);
    #[cfg(not(target_arch = "wasm32"))]
    {
        let _ = key;
        Err(Error::local(
            "MISSING_COMPONENT_HOST",
            "Run this component with Cell",
        ))
    }
}

fn single<T: DeserializeOwned>(json: &str, optional: bool) -> Result<Option<T>> {
    let mut rows: Vec<Value> = serde_json::from_str(json).map_err(|_| Error::decode())?;
    match rows.len() {
        0 if optional => Ok(None),
        1 => serde_json::from_value(rows.pop().unwrap())
            .map(Some)
            .map_err(|_| Error::decode()),
        _ => Err(Error::local("PG_ROW_COUNT", "Unexpected number of rows")),
    }
}

impl Database {
    async fn run(&self, sql: &str, params: &[&dyn Param], execute: bool) -> Result<String> {
        let args = bindings(params)?;
        #[cfg(target_arch = "wasm32")]
        return host::run(self.0, sql.to_owned(), args, execute)
            .await
            .map_err(Error::from);
        #[cfg(not(target_arch = "wasm32"))]
        {
            let _ = (self.0, sql, args, execute);
            Err(Error::local(
                "MISSING_COMPONENT_HOST",
                "Run this component with Cell",
            ))
        }
    }

    /// Return all rows, including an empty vector when nothing matched.
    pub async fn query<T: DeserializeOwned>(
        &self,
        sql: &str,
        params: &[&dyn Param],
    ) -> Result<Vec<T>> {
        let json = self.run(sql, params, false).await?;
        serde_json::from_str(&json).map_err(|_| Error::decode())
    }

    /// Require exactly one row.
    pub async fn query_one<T: DeserializeOwned>(
        &self,
        sql: &str,
        params: &[&dyn Param],
    ) -> Result<T> {
        let json = self.run(sql, params, false).await?;
        single(&json, false).map(Option::unwrap)
    }

    /// Return `None` for zero rows. Multiple rows produce `PG_ROW_COUNT`.
    pub async fn query_optional<T: DeserializeOwned>(
        &self,
        sql: &str,
        params: &[&dyn Param],
    ) -> Result<Option<T>> {
        let json = self.run(sql, params, false).await?;
        single(&json, true)
    }

    /// Return the affected row count for one statement, including zero.
    pub async fn execute(&self, sql: &str, params: &[&dyn Param]) -> Result<u64> {
        let json = self.run(sql, params, true).await?;
        serde_json::from_str(&json).map_err(|_| Error::decode())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn binds_mixed_values_without_interpolation_or_lossy_nulls() {
        let name = "O'Reilly";
        let encoded = bindings(&[
            &3i32,
            &name,
            &true,
            &None::<i32>,
            &1.5f64,
            &serde_json::json!({"x":7}),
        ])
        .unwrap();
        assert_eq!(encoded, r#"[3,"O'Reilly",true,null,1.5,{"x":7}]"#);
        assert_eq!(bindings(&[&f64::NAN]).unwrap_err().name, "PG_PARAM");
        assert_eq!(bindings(&[&u64::MAX]).unwrap_err().name, "PG_PARAM");
        assert_eq!(
            bindings(&[&1i32 as &dyn Param; 129]).unwrap_err().name,
            "PG_LIMIT"
        );
    }

    #[test]
    fn checks_cardinality_before_decoding_and_redacts_invalid_rows() {
        #[derive(serde::Deserialize, Debug, PartialEq)]
        struct Item {
            id: i64,
            label: Option<String>,
        }
        assert_eq!(single::<Item>("[]", true).unwrap(), None);
        assert_eq!(
            single::<Item>("[]", false).unwrap_err().name,
            "PG_ROW_COUNT"
        );
        for optional in [true, false] {
            assert_eq!(
                single::<Item>(r#"[{"id":1,"label":null}]"#, optional).unwrap(),
                Some(Item { id: 1, label: None })
            );
            assert_eq!(
                single::<Item>("[{},{}]", optional).unwrap_err().name,
                "PG_ROW_COUNT"
            );
            let err = single::<Item>(r#"[{"id":"private"}]"#, optional).unwrap_err();
            assert_eq!(err.name, "PG_DECODE");
            assert!(!err.to_string().contains("private"));
        }
    }
}
