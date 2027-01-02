//! One application-specific wire format. The platform knows no model schema.
use cell_sdk::observer::{Event, State};
use serde::Deserialize;

#[derive(Deserialize)]
struct Message {
    usage: Option<Usage>,
    increment: Option<u64>,
}

#[derive(Deserialize)]
struct Usage {
    input_tokens: Option<u64>,
    output_tokens: Option<u64>,
    total_tokens: Option<u64>,
}

fn observe(event: Event<'_>, state: &mut State) -> bool {
    let data = event.data();
    if data.as_ref() == b"[DONE]" {
        // In this synthetic protocol an end marker confirms prior counts.
        // An empty or refused response without counts is still unknown.
        state.final_usage = state.input_tokens.is_some()
            || state.output_tokens.is_some()
            || state.total_tokens.is_some();
        return true;
    }
    if data.is_empty() {
        return true;
    }
    let Ok(message) = serde_json::from_slice::<Message>(&data) else {
        return false;
    };
    if let Some(snapshot) = message.usage {
        // A snapshot replaces the previous value, including any deltas.
        // Missing fields stay unknown. Never estimate a total from event count.
        state.input_tokens = snapshot.input_tokens;
        state.output_tokens = snapshot.output_tokens;
        state.total_tokens = snapshot.total_tokens;
    } else if let Some(delta) = message.increment {
        let Some(next) = state.total_tokens.unwrap_or(0).checked_add(delta) else {
            return false;
        };
        state.total_tokens = Some(next);
    }
    true
}

cell_sdk::export_sse_observer!(observe);

#[test]
fn snapshot_replaces_deltas_and_zero_is_known() {
    let mut state = State::default();
    for raw in [
        br#"data: {"increment":3}"#.as_slice(),
        br#"data: {"usage":{"total_tokens":0}}"#,
        b"data: [DONE]",
    ] {
        assert!(observe(Event::from_block(raw), &mut state));
    }
    assert!(state.final_usage);
    assert_eq!(state.total_tokens, Some(0));
    assert!(state.input_tokens.is_none());
}
