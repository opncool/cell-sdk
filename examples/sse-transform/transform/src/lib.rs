//! Extract only counts from the synthetic usage feed. Each decision covers a
//! whole block, including any comments or metadata that came with its data.
use cell_sdk::observer::{Action, Event, Output, State};
use serde::Deserialize;
use std::fmt::Write;

#[derive(Deserialize)]
struct Message {
    usage: Option<Usage>,
    increment: Option<u64>,
}

#[derive(Deserialize)]
struct Usage {
    total_tokens: Option<u64>,
}

fn transform(event: Event<'_>, state: &mut State, out: &mut Output) -> Action {
    let plain_end = event.block() == b"data: [DONE]";
    let data = event.data();
    if data.as_ref() == b"[DONE]" {
        state.final_usage = state.total_tokens.is_some();
        return if plain_end {
            Action::Pass
        } else if out.append(b"[DONE]") {
            Action::Replace
        } else {
            Action::Abort
        };
    }
    if data.is_empty() {
        return Action::Drop;
    }
    let Ok(message) = serde_json::from_slice::<Message>(&data) else {
        return Action::Abort;
    };
    let total = match (message.usage, message.increment) {
        (
            Some(Usage {
                total_tokens: Some(n),
            }),
            None,
        ) => n,
        (None, Some(n)) => {
            let Some(next) = state.total_tokens.unwrap_or(0).checked_add(n) else {
                return Action::Abort;
            };
            next
        }
        (Some(_), Some(_)) => return Action::Abort,
        _ => return Action::Drop,
    };
    state.total_tokens = Some(total);
    if write!(out, r#"{{"type":"usage","total_tokens":{total}}}"#).is_err() {
        return Action::Abort;
    }
    Action::Replace
}

cell_sdk::export_sse_transformer!(transform);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn count_before_replacing_and_never_pass_metadata() {
        let mut state = State::default();
        let mut step = |block: &[u8]| {
            let mut output = Output::new();
            let action = transform(Event::from_block(block), &mut state, &mut output);
            (action, output.as_bytes().to_vec())
        };
        assert_eq!(step(b": note").0, Action::Drop);
        assert_eq!(step(b"data: {\"extra\":true}").0, Action::Drop);
        assert_eq!(
            step(b"id: private\ndata: {\"increment\":2}"),
            (
                Action::Replace,
                br#"{"type":"usage","total_tokens":2}"#.to_vec()
            )
        );
        assert_eq!(
            step(b"data: {\"usage\":{\"total_tokens\":7}}"),
            (
                Action::Replace,
                br#"{"type":"usage","total_tokens":7}"#.to_vec()
            )
        );
        assert_eq!(
            step(b": hidden\ndata: [DONE]"),
            (Action::Replace, b"[DONE]".to_vec())
        );
        assert_eq!(step(b"data: [DONE]").0, Action::Pass);
        assert_eq!(state.total_tokens, Some(7));
        assert!(state.final_usage);
    }

    #[test]
    fn reject_malformed_or_ambiguous_usage() {
        for block in [b"data: ?" as &[u8], br#"data: {"usage":{},"increment":1}"#] {
            assert_eq!(
                transform(
                    Event::from_block(block),
                    &mut State::default(),
                    &mut Output::new()
                ),
                Action::Abort
            );
        }
    }
}
