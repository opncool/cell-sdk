//! Keep common replacements inside the callback's first Wasm memory page.
//! Growth is permitted for rare large blocks, but disqualifies a hot instance
//! from reuse. The host still validates byte length, framing and UTF-8.
use std::fmt;

const INLINE: usize = 2048;
const LIMIT: usize = 96 * 1024;

/// Scratch space for one replacement. Use `write!` with `std::fmt::Write`
/// or `append`, then return `Action::Replace`. Supply only the data payload.
/// A failed write aborts the block even if the handler ignores the error.
pub struct Output {
    small: [u8; INLINE],
    large: Vec<u8>,
    len: usize,
    failed: bool,
}

impl Default for Output {
    fn default() -> Self {
        Self::new()
    }
}

impl Output {
    /// Construct empty scratch space for a native callback test.
    pub const fn new() -> Self {
        Self {
            small: [0; INLINE],
            large: Vec::new(),
            len: 0,
            failed: false,
        }
    }

    /// Append payload bytes. False means the block must be rejected.
    #[must_use]
    pub fn append(&mut self, bytes: &[u8]) -> bool {
        if self.failed || bytes.len() > LIMIT - self.len {
            self.failed = true;
            return false;
        }
        let next = self.len + bytes.len();
        if next <= INLINE {
            self.small[self.len..next].copy_from_slice(bytes);
        } else {
            if next > self.large.capacity() {
                let capacity = next.next_power_of_two().min(LIMIT);
                if self
                    .large
                    .try_reserve_exact(capacity - self.large.len())
                    .is_err()
                {
                    self.failed = true;
                    return false;
                }
            }
            if self.len <= INLINE {
                self.large.extend_from_slice(&self.small[..self.len]);
            }
            self.large.extend_from_slice(bytes);
        }
        self.len = next;
        true
    }

    /// Inspect the pending data, before host validation.
    pub fn as_bytes(&self) -> &[u8] {
        if self.len <= INLINE {
            &self.small[..self.len]
        } else {
            &self.large
        }
    }

    /// Edit the pending data without allocating another copy.
    pub fn as_bytes_mut(&mut self) -> &mut [u8] {
        if self.len <= INLINE {
            &mut self.small[..self.len]
        } else {
            &mut self.large
        }
    }

    /// Check whether any write exceeded the output or memory budget.
    pub fn failed(&self) -> bool {
        self.failed
    }

    #[cfg(any(test, all(target_arch = "wasm32", target_os = "unknown")))]
    pub(super) fn reset(&mut self) {
        self.len = 0;
        self.large.clear();
        self.failed = false;
    }
}

impl fmt::Write for Output {
    fn write_str(&mut self, text: &str) -> fmt::Result {
        if self.append(text.as_bytes()) {
            Ok(())
        } else {
            Err(fmt::Error)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::observer::{Action, dispatch_transform};
    use std::fmt::Write;

    #[test]
    fn append_across_both_limits_and_reset() {
        let mut out = Output::new();
        assert!(out.append(&[42; INLINE]));
        assert_eq!(out.large.capacity(), 0);
        write!(&mut out, "{}", 123).unwrap();
        assert_eq!(&out.as_bytes()[INLINE..], b"123");
        out.as_bytes_mut()[INLINE] = b'9';
        assert_eq!(out.as_bytes()[INLINE], b'9');
        assert!(out.append(&vec![0; LIMIT - INLINE - 3]));
        assert_eq!(out.as_bytes().len(), LIMIT);
        assert!(!out.append(b"x"));
        assert!(out.failed());
        out.reset();
        assert!(out.as_bytes().is_empty() && !out.failed());
        assert!(out.append(&[5; INLINE + 1]));
        assert_eq!(out.as_bytes(), &[5; INLINE + 1]);
    }

    #[test]
    fn ignored_error_aborts_even_an_explicit_pass() {
        let mut buf = [0; 64];
        let rc = dispatch_transform(&mut buf, |_, _, out| {
            let _ = out.append(&vec![9; LIMIT + 1]);
            Action::Pass
        });
        assert_eq!(rc, 1);
        let rc = dispatch_transform(&mut buf, |_, _, out| {
            assert!(out.as_bytes().is_empty());
            Action::Drop
        });
        assert_eq!(rc, 2);
    }
}
