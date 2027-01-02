//! Synchronous core Wasm callbacks for SSE observation and transformation.
//! Build the callback separately with only the `sse-callback` SDK feature.
//! The host may replace the instance between any two events.
use std::borrow::Cow;

mod output;
pub use output::Output;

/// Per-stream data. Only the three numeric counts and finality can appear in
/// the end record. `scratch` is private to the callback and dies with the flow.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct State {
    pub input_tokens: Option<u64>,
    pub output_tokens: Option<u64>,
    pub total_tokens: Option<u64>,
    pub final_usage: bool,
    pub scratch: [u8; 32],
}

/// One complete event with normalized LF line breaks, without a terminating blank line.
pub struct Event<'a>(Block<'a>);

enum Block<'a> {
    Fixture(&'a [u8]),
    // A private copy in the guest, never the response body.
    Input(&'a mut [u8]),
}

fn field(line: &[u8]) -> (&[u8], &[u8]) {
    match line.iter().position(|b| *b == b':') {
        Some(i) => {
            let value = &line[i + 1..];
            (&line[..i], value.strip_prefix(b" ").unwrap_or(value))
        }
        None => (line, &line[0..0]),
    }
}

/// Wasm32 has native 64-bit operations. Test eight bytes together without
/// SIMD, alignment assumptions or reading past the end of the event.
#[inline]
fn single_line(bytes: &[u8]) -> bool {
    let (words, rest) = bytes.as_chunks::<8>();
    for word in words {
        // XOR maps LF to zero. Subtracting one sets a zero byte's high
        // bit. Mask off bytes whose high bit was already set.
        let diff = u64::from_ne_bytes(*word) ^ u64::from_ne_bytes([b'\n'; 8]);
        if diff.wrapping_sub(0x0101_0101_0101_0101) & !diff & 0x8080_8080_8080_8080 != 0 {
            return false;
        }
    }
    !rest.contains(&b'\n')
}

// Each value is shorter than the field that contains it. Reading one
// complete line before moving it keeps the write cursor behind the reader.
fn join_data(block: &mut [u8]) -> &[u8] {
    let mut read = 0;
    let mut written = 0;
    let mut first = true;
    while read < block.len() {
        let end = block[read..]
            .iter()
            .position(|&b| b == b'\n')
            .map_or(block.len(), |offset| read + offset);
        let (name, value) = field(&block[read..end]);
        if name == b"data" {
            let len = value.len();
            if !first {
                block[written] = b'\n';
                written += 1;
            }
            block.copy_within(end - len..end, written);
            written += len;
            first = false;
        }
        read = end + 1;
    }
    &block[..written]
}

impl<'a> Event<'a> {
    /// Construct an event from an already framed block for an application test.
    pub fn from_block(raw: &'a [u8]) -> Self {
        Self(Block::Fixture(raw))
    }

    /// The entire normalized block including comments and metadata.
    /// Check this before passing through a block using a strict allowlist.
    pub fn block(&self) -> &[u8] {
        match &self.0 {
            Block::Fixture(raw) => raw,
            Block::Input(raw) => raw,
        }
    }

    pub fn fields(&self) -> impl Iterator<Item = (&[u8], &[u8])> {
        self.block()
            .split(|b| *b == b'\n')
            .filter(|line| !line.is_empty() && line[0] != b':')
            .map(field)
    }
    /// Consume the event and join `data` lines with LF. Inspect fields first.
    /// In a callback the input is compacted in place, without a second
    /// event-sized allocation. Reading the event never mutates the wire bytes.
    pub fn data(self) -> Cow<'a, [u8]> {
        let raw = match self.0 {
            Block::Input(raw) => {
                if raw.starts_with(b"data:") && single_line(&raw[5..]) {
                    let value = &raw[5..];
                    return Cow::Borrowed(value.strip_prefix(b" ").unwrap_or(value));
                }
                return Cow::Borrowed(join_data(raw));
            }
            Block::Fixture(raw) => raw,
        };
        if !raw.contains(&b'\n') {
            let (key, value) = field(raw);
            return Cow::Borrowed(if key == b"data" { value } else { &[] });
        }
        let mut data = raw.to_vec();
        let len = join_data(&mut data).len();
        data.truncate(len);
        Cow::Owned(data)
    }
}

/// Decision for one complete block. Only an explicit pass returns the
/// original bytes. Replacement discards all original fields.
#[derive(Debug, PartialEq, Eq)]
pub enum Action {
    Pass,
    Drop,
    /// Emit the contents of `Output`. The host supplies the SSE framing.
    Replace,
    Abort,
}

fn call<T>(buf: &mut [u8], handler: impl FnOnce(Event<'_>, &mut State) -> T) -> Option<T> {
    let (raw, event) = buf.split_at_mut(64);
    let count = |i: usize| {
        let n = u64::from_le_bytes(raw[i..i + 8].try_into().unwrap());
        (n != u64::MAX).then_some(n)
    };
    let mut state = State {
        input_tokens: count(0),
        output_tokens: count(8),
        total_tokens: count(16),
        final_usage: raw[24] == 1,
        scratch: raw[32..64].try_into().unwrap(),
    };
    let result = handler(Event(Block::Input(event)), &mut state);
    for (target, value) in raw[..24].as_chunks_mut::<8>().0.iter_mut().zip([
        state.input_tokens,
        state.output_tokens,
        state.total_tokens,
    ]) {
        if value.is_some_and(|n| n > (1 << 53) - 1) {
            return None;
        }
        target.copy_from_slice(&value.unwrap_or(u64::MAX).to_le_bytes());
    }
    raw[24] = u8::from(state.final_usage);
    raw[32..64].copy_from_slice(&state.scratch);
    Some(result)
}

#[doc(hidden)]
pub fn dispatch(buf: &mut [u8], handler: fn(Event<'_>, &mut State) -> bool) -> u32 {
    match call(buf, handler) {
        Some(true) => 0,
        Some(false) => 1,
        None => 2,
    }
}

#[doc(hidden)]
#[cfg(any(test, all(target_arch = "wasm32", target_os = "unknown")))]
pub fn dispatch_transform(
    buf: &mut [u8],
    handler: fn(Event<'_>, &mut State, &mut Output) -> Action,
) -> u64 {
    // The exported result must stay alive after this function returns.
    // The host copies approved bytes before restoring or dropping the Store.
    thread_local! {
        static OUTPUT: std::cell::RefCell<Output> = const { std::cell::RefCell::new(Output::new()) };
    }
    OUTPUT.with_borrow_mut(|out| {
        out.reset();
        let result = call(buf, |event, state| handler(event, state, out));
        if out.failed() {
            return 1;
        }
        match result {
            Some(Action::Pass) => 0,
            Some(Action::Drop) => 2,
            Some(Action::Replace) => {
                let data = out.as_bytes();
                ((data.as_ptr() as u64) << 32) | data.len() as u64
            }
            Some(Action::Abort) | None => 1,
        }
    })
}

/// Export a function `fn(Event<'_>, &mut State) -> bool`. Returning false ends
/// observation for this stream and preserves the original HTTP response.
#[macro_export]
macro_rules! export_sse_observer {
    ($handler:path) => {
        const _: fn($crate::observer::Event<'_>, &mut $crate::observer::State) -> bool = $handler;
        $crate::__cell_sse_exports!($handler, cell_sse_event, dispatch, u32);
    };
}

/// Export a `fn(Event<'_>, &mut State, &mut Output) -> Action`.
/// Choose an `Action` even for comments, empty blocks and event metadata.
#[macro_export]
macro_rules! export_sse_transformer {
    ($handler:path) => {
        const _: fn(
            $crate::observer::Event<'_>,
            &mut $crate::observer::State,
            &mut $crate::observer::Output,
        ) -> $crate::observer::Action = $handler;
        $crate::__cell_sse_exports!($handler, cell_sse_transform, dispatch_transform, u64);
    };
}

#[doc(hidden)]
#[macro_export]
macro_rules! __cell_sse_exports {
    ($handler:path, $name:ident, $dispatch:ident, $ret:ty) => {
        #[cfg(all(target_arch = "wasm32", target_os = "unknown"))]
        const _: () = {
            static mut INPUT: [u8; 8192 + 64] = [0; 8192 + 64];
            static mut SPILL: Option<Box<[u8]>> = None;
            #[unsafe(no_mangle)]
            pub extern "C" fn cell_sse_input() -> u32 {
                (&raw mut INPUT) as u32
            }
            #[unsafe(no_mangle)]
            pub extern "C" fn cell_sse_prepare(len: u32) -> u32 {
                if !(8193..=98304).contains(&len) {
                    return 0;
                }
                let mut area = vec![0u8; len as usize + 64].into_boxed_slice();
                let address = area.as_mut_ptr() as u32;
                // SAFETY: the single-threaded module has no imports and cannot
                // re-enter itself. Growth makes this a single-use instance.
                unsafe {
                    SPILL = Some(area);
                }
                address
            }
            #[unsafe(no_mangle)]
            pub extern "C" fn $name(len: u32) -> $ret {
                if len > 98304 {
                    return 1;
                }
                let size = len as usize + 64;
                // SAFETY: one synchronous invocation exclusively owns the
                // memory. Only an in-bounds slice is exposed to the handler.
                unsafe {
                    if len <= 8192 {
                        let data = &mut *(&raw mut INPUT);
                        $crate::observer::$dispatch(&mut data[..size], $handler)
                    } else {
                        let area = &mut *(&raw mut SPILL);
                        // The host still has to read back the state after
                        // the callback returns. Retain ownership until reset.
                        let Some(raw) = area.as_deref_mut() else {
                            return 1;
                        };
                        if raw.len() != size {
                            return 1;
                        }
                        $crate::observer::$dispatch(raw, $handler)
                    }
                }
            }
        };
    };
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn single_line_matches_byte_search_for_all_pairs_alignments_and_tails() {
        for pair in 0..=u16::MAX {
            let mut raw = [0x8b; 17];
            let offset = (pair as usize) % 8;
            raw[offset..offset + 2].copy_from_slice(&pair.to_le_bytes());
            assert_eq!(single_line(&raw), !raw.contains(&b'\n'));
        }
        let mut raw = [0x0b; 80];
        for start in 0..8 {
            for end in start..=raw.len() {
                assert!(single_line(&raw[start..end]));
                for i in start..end {
                    raw[i] = b'\n';
                    assert!(!single_line(&raw[start..end]));
                    raw[i] = 0x0b;
                }
            }
        }
    }

    #[test]
    fn multiline_and_empty() {
        assert_eq!(
            Event::from_block(b": keep\nid: 27\ndata: a\ndata:  b\ndata")
                .data()
                .as_ref(),
            b"a\n b\n"
        );
        assert_eq!(Event::from_block(b"data:").data().as_ref(), b"");
    }
    #[test]
    fn single_line_matches_normal_field_parsing() {
        for raw in [
            b"data:".as_slice(),
            b"data:  hello",
            b"data:no-space",
            b"data:\tvalue",
            b"data: :data",
            b"data: \xff",
            b"data: [DONE]",
        ] {
            let event = Event::from_block(raw);
            let expected = event.fields().next().unwrap().1.to_vec();
            assert!(matches!(event.data(),Cow::Borrowed(actual) if actual==expected));
        }
        assert_eq!(
            Event::from_block(b"data: a\nid: 7\ndata:\ndata:b")
                .data()
                .as_ref(),
            b"a\n\nb"
        );
    }

    #[test]
    fn callback_compacts_multiline_payload_in_the_guest_copy() {
        let lines: &[&[u8]] = &[
            b"data",
            b"data:",
            b"data:  text",
            b"data:\\n",
            b": heartbeat",
            b"id: 5",
            b"data:\xff",
            b"retry: 10",
            b"data:\t",
        ];
        for &first in lines {
            for &second in lines {
                for &third in lines {
                    let mut block = [first, second, third].join(&b'\n');
                    let expected = Event::from_block(&block)
                        .fields()
                        .filter_map(|(name, value)| (name == b"data").then_some(value))
                        .collect::<Vec<_>>()
                        .join(&b'\n');
                    let event = Event(Block::Input(&mut block));
                    assert!(matches!(event.data(),Cow::Borrowed(actual) if actual == expected));
                }
            }
        }
    }

    #[test]
    fn zero_is_distinct_from_missing() {
        let mut record = [0; 64];
        record[..24].fill(255);
        assert_eq!(
            dispatch(&mut record, |_, s| {
                assert_eq!(s.total_tokens, None);
                s.total_tokens = Some(0);
                s.scratch[31] = 7;
                true
            }),
            0
        );
        assert_eq!(
            dispatch(&mut record, |_, s| {
                assert_eq!(s.total_tokens, Some(0));
                assert_eq!(s.scratch[31], 7);
                s.final_usage = true;
                true
            }),
            0
        );
        assert_eq!(record[24], 1);
    }
}
