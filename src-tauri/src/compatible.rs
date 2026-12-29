//! OpenAI Chat Completions request profiles. Apply after resolving local images.
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Mode {
    #[default]
    Standard,
    Minimal,
    Modern,
    Plain,
}

type Object = Map<String, Value>;
const ASSISTANT_FIELDS: &[&str] = &["tool_calls", "function_call", "refusal", "audio"];

pub(crate) fn normalize(payload: &mut Value, mode: Mode) -> Result<(), String> {
    let request = payload.as_object_mut().ok_or("Expected a JSON object.")?;
    let model = request
        .get("model")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or("Enter a model ID in the model field.")?;
    request.insert("model".into(), model.into());
    if let Some(stream) = request.get_mut("stream").filter(|v| !v.is_null()) {
        if !boolean(stream) {
            return Err("Set stream to true or false.".into());
        }
    }

    let messages = request
        .get_mut("messages")
        .and_then(Value::as_array_mut)
        .filter(|a| !a.is_empty())
        .ok_or("Expected a nonempty messages array.")?;
    for (i, message) in messages.iter_mut().enumerate() {
        normalize_message(message).map_err(|error| format!("messages[{i}]. {error}"))?;
    }
    if mode == Mode::Plain {
        *messages = plain_messages(messages)?;
    }

    normalize_options(request, mode);
    Ok(())
}

fn normalize_options(request: &mut Object, mode: Mode) {
    let streaming = request.get("stream").and_then(Value::as_bool) == Some(true);
    request.retain(|key, value| {
        if value.is_null() {
            return false;
        }
        match key.as_str() {
            "model" | "messages" | "stream" => true,
            _ if matches!(mode, Mode::Minimal | Mode::Plain) => false,
            "stream_options" => {
                streaming
                    && value.as_object_mut().is_some_and(|options| {
                        options.retain(|k, v| {
                            matches!(k.as_str(), "include_obfuscation" | "include_usage")
                                && boolean(v)
                        });
                        !options.is_empty()
                    })
            }
            "max_completion_tokens" | "max_tokens" | "n" => integer(value, 1),
            "store" | "parallel_tool_calls" => boolean(value),
            "metadata"
            | "audio"
            | "moderation"
            | "response_format"
            | "web_search_options"
            | "prompt_cache_options" => value.is_object(),
            "tools" | "functions" | "modalities" => value.as_array().is_some_and(|a| !a.is_empty()),
            "tool_choice" | "function_call" => value.is_string() || value.is_object(),
            "reasoning_effort"
            | "verbosity"
            | "user"
            | "safety_identifier"
            | "service_tier"
            | "prompt_cache_key"
            | "prompt_cache_retention" => value.is_string(),
            // Reasoning endpoints often reject these even at their default values.
            _ if mode == Mode::Modern => false,
            "temperature" => number(value, 0., 2.),
            "top_p" => number(value, 0., 1.),
            "presence_penalty" | "frequency_penalty" => number(value, -2., 2.),
            "seed" => integer(value, i64::MIN),
            "top_logprobs" => integer(value, 0) && value.as_i64().is_some_and(|n| n <= 20),
            "logprobs" => boolean(value),
            "logit_bias" | "prediction" => value.is_object(),
            "stop" => {
                value.as_str().is_some_and(|s| !s.is_empty())
                    || value.as_array().is_some_and(|a| {
                        (1..=4).contains(&a.len()) && a.iter().all(Value::is_string)
                    })
            }
            _ => false,
        }
    });
    if request.get("logprobs").and_then(Value::as_bool) != Some(true) {
        request.remove("top_logprobs");
    }
    let (preferred, fallback) = if mode == Mode::Modern {
        ("max_completion_tokens", "max_tokens")
    } else {
        ("max_tokens", "max_completion_tokens")
    };
    if let Some(limit) = request.remove(fallback) {
        request.entry(preferred).or_insert(limit);
    }
}

fn boolean(value: &mut Value) -> bool {
    let parsed = match value {
        Value::Bool(_) => return true,
        Value::String(s) => s.trim().parse::<bool>().ok(),
        Value::Number(n) => n.as_u64().filter(|n| *n <= 1).map(|n| n == 1),
        _ => None,
    };
    if let Some(flag) = parsed {
        *value = flag.into();
    }
    parsed.is_some()
}

fn parse_number(value: &mut Value) {
    if let Value::String(s) = value {
        if let Ok(n) = s.trim().parse::<serde_json::Number>() {
            *value = Value::Number(n);
        }
    }
}

fn number(value: &mut Value, min: f64, max: f64) -> bool {
    parse_number(value);
    value.as_f64().is_some_and(|n| (min..=max).contains(&n))
}

fn integer(value: &mut Value, min: i64) -> bool {
    parse_number(value);
    value.as_i64().is_some_and(|n| n >= min)
}

fn normalize_message(value: &mut Value) -> Result<(), &'static str> {
    let message = value.as_object_mut().ok_or("Expected a message object.")?;
    let raw_role = message.get("role").and_then(Value::as_str);
    let role = [
        "user",
        "system",
        "developer",
        "assistant",
        "tool",
        "function",
    ]
    .into_iter()
    .find(|role| raw_role == Some(*role))
    .ok_or("Unknown message role.")?;
    let tool_turn = role == "assistant"
        && message
            .get("tool_calls")
            .and_then(Value::as_array)
            .is_some_and(|calls| !calls.is_empty());
    message.retain(|key, value| match key.as_str() {
        "role" | "content" => true,
        "name" => role != "tool" && value.is_string(),
        "tool_call_id" => role == "tool" && value.is_string(),
        "tool_calls" => tool_turn,
        // Providers can require the original reasoning or an opaque signature
        // alongside an assistant tool call when accepting the tool result.
        "reasoning" | "reasoning_content" => tool_turn && value.is_string(),
        "reasoning_details" => tool_turn && value.is_array(),
        "extra_content" => tool_turn && value.is_object(),
        "function_call" | "audio" | "refusal" => role == "assistant" && !value.is_null(),
        _ => false,
    });
    if role == "tool" && !message.contains_key("tool_call_id") {
        return Err("Tool results require a tool_call_id.");
    }
    if role == "function" && !message.contains_key("name") {
        return Err("Function results require a name field.");
    }
    let content_optional = role == "function"
        || (role == "assistant" && ASSISTANT_FIELDS.iter().any(|k| message.contains_key(*k)));
    match message.get_mut("content") {
        Some(Value::String(_)) => Ok(()),
        Some(Value::Array(parts)) if !parts.is_empty() => {
            for part in parts {
                normalize_part(part.as_object_mut().ok_or("Invalid message part.")?, role)?;
            }
            Ok(())
        }
        None | Some(Value::Null) if content_optional => Ok(()),
        _ => Err("Expected text or a nonempty array in the content field."),
    }
}

fn normalize_part(part: &mut Object, role: &str) -> Result<(), &'static str> {
    let field = match part.get("type").and_then(Value::as_str) {
        Some("text") if part.get("text").is_some_and(Value::is_string) => "text",
        Some("refusal")
            if role == "assistant" && part.get("refusal").is_some_and(Value::is_string) =>
        {
            "refusal"
        }
        Some("image_url") if role == "user" => {
            let image = part
                .get_mut("image_url")
                .ok_or("Missing image_url field.")?;
            if image.is_string() {
                *image = json!({"url": image.take()});
            }
            let info = image.as_object_mut().ok_or("Invalid image_url format.")?;
            if !info.get("url").is_some_and(Value::is_string) {
                return Err("Missing image_url.url.");
            }
            info.retain(|key, v| matches!(key.as_str(), "url" | "detail") && v.is_string());
            "image_url"
        }
        Some("input_audio") if role == "user" => {
            let audio = part
                .get_mut("input_audio")
                .and_then(Value::as_object_mut)
                .ok_or("Missing input_audio field.")?;
            audio.retain(|key, v| matches!(key.as_str(), "data" | "format") && v.is_string());
            if audio.len() != 2 {
                return Err("The input_audio field requires data and format.");
            }
            "input_audio"
        }
        Some("file") if role == "user" => {
            let file = part
                .get_mut("file")
                .and_then(Value::as_object_mut)
                .ok_or("Missing file field.")?;
            file.retain(|key, v| {
                matches!(key.as_str(), "file_data" | "file_id" | "filename") && v.is_string()
            });
            if !file.contains_key("file_data") && !file.contains_key("file_id") {
                return Err("Files require file_data or file_id.");
            }
            "file"
        }
        _ => return Err("This message role does not support this content type."),
    };
    part.retain(|key, _| {
        key == field || matches!(key.as_str(), "type" | "prompt_cache_breakpoint")
    });
    Ok(())
}

fn plain_messages(messages: &[Value]) -> Result<Vec<Value>, String> {
    let mut system = String::new();
    let mut turns: Vec<(&str, String)> = Vec::new();
    for message in messages {
        let role = message["role"].as_str().ok_or("Missing message role.")?;
        if matches!(role, "tool" | "function")
            || ASSISTANT_FIELDS.iter().any(|k| !message[k].is_null())
        {
            return Err("Plain mode supports text conversations only.".into());
        }
        let text = if matches!(role, "system" | "developer") {
            &mut system
        } else {
            if turns.last().is_none_or(|(last, _)| *last != role) {
                turns.push((role, String::new()));
            }
            &mut turns.last_mut().unwrap().1
        };
        if !text.is_empty() {
            text.push_str("\n\n");
        }
        match &message["content"] {
            Value::String(s) => text.push_str(s),
            Value::Array(parts) => {
                for part in parts {
                    if part["type"] != "text" {
                        return Err("Plain mode does not support images or other attachments. Choose a different mode.".into());
                    }
                    text.push_str(part["text"].as_str().ok_or("Missing message text.")?);
                }
            }
            _ => return Err("Plain mode requires message text.".into()),
        }
    }
    if turns.is_empty() {
        return Err("Plain mode requires at least one conversation turn.".into());
    }
    let mut output = Vec::with_capacity(turns.len() + 1);
    if !system.is_empty() {
        output.push(json!({"role":"system","content":system}));
    }
    for (role, content) in turns {
        output.push(json!({"role":role,"content":content}));
    }
    Ok(output)
}

/// Present a completed Chat Completions response to a streaming client. Keep
/// reasoning, answer, finish and usage separate for clients reading one at a time.
pub(crate) fn json_to_sse(body: &[u8]) -> Result<String, String> {
    const INVALID: &str = "The provider’s response has no Chat Completions message.";
    let mut response: Object = serde_json::from_slice(body)
        .map_err(|_| "The provider returned invalid Chat Completions JSON.")?;
    if response.get("error").is_some_and(|e| !e.is_null()) {
        return Err("The provider returned an error.".into());
    }
    let Some(Value::Array(choices)) = response.remove("choices") else {
        return Err(INVALID.into());
    };
    if choices.is_empty() {
        return Err(INVALID.into());
    }
    let mut thoughts = vec![];
    let mut answers = vec![];
    let mut finished = vec![];
    for (i, mut choice) in choices.into_iter().enumerate() {
        let index = choice["index"].as_u64().unwrap_or(i as u64);
        let filtered = choice["finish_reason"] == "content_filter";
        let message = choice
            .get_mut("message")
            .and_then(Value::as_object_mut)
            .ok_or(INVALID)?;
        message.entry("role").or_insert_with(|| json!("assistant"));
        if let Some(calls) = message.get_mut("tool_calls").and_then(Value::as_array_mut) {
            for (j, call) in calls.iter_mut().enumerate() {
                call.as_object_mut()
                    .ok_or(INVALID)?
                    .entry("index")
                    .or_insert_with(|| j.into());
            }
        }

        let mut thought = Object::new();
        for key in ["reasoning_content", "reasoning", "reasoning_details"] {
            if let Some(value) = message.remove(key).filter(|v| !v.is_null()) {
                thought.insert(key.into(), value);
            }
        }
        if !thought.is_empty() {
            if let Some(role) = message.remove("role") {
                thought.insert("role".into(), role);
            }
            let mut reasoning = json!({"index":index,"finish_reason":null});
            reasoning["delta"] = Value::Object(thought);
            thoughts.push(reasoning);
        } else if !filtered
            && !message.get("content").is_some_and(Value::is_string)
            && !ASSISTANT_FIELDS
                .iter()
                .any(|key| message.get(*key).is_some_and(|v| !v.is_null()))
        {
            return Err(INVALID.into());
        }
        let delta = choice["message"].take();
        let mut answer = json!({"index":index,"finish_reason":null});
        answer["delta"] = delta;
        answer["logprobs"] = choice["logprobs"].take();
        answers.push(answer);
        let reason = choice["finish_reason"].as_str().unwrap_or("stop");
        finished.push(json!({"index":index,"delta":{},"finish_reason":reason,"logprobs":null}));
    }

    let usage = response.remove("usage").filter(Value::is_object);
    response.retain(|k, _| {
        matches!(
            k.as_str(),
            "id" | "created" | "model" | "system_fingerprint" | "service_tier"
        )
    });
    let mut chunk = Value::Object(response);
    chunk["object"] = "chat.completion.chunk".into();
    if usage.is_some() {
        chunk["usage"] = Value::Null;
    }
    let mut sse = String::with_capacity(body.len());
    for events in [thoughts, answers, finished] {
        if !events.is_empty() {
            chunk["choices"] = Value::Array(events);
            sse.push_str(&format!("data: {chunk}\n\n"));
        }
    }
    if let Some(usage) = usage {
        chunk["choices"] = json!([]);
        chunk["usage"] = usage;
        sse.push_str(&format!("data: {chunk}\n\n"));
    }
    sse.push_str("data: [DONE]\n\n");
    Ok(sse)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn chat() -> Value {
        json!({
            "model":"  org/model  ",
            "messages":[{"role":"user","content":"Привет!","isBot":false}],
            "stream":"true",
            "stream_options":{"include_usage":"true","foo":1},
            "max_tokens":"512","max_completion_tokens":256,"temperature":"0.75",
            "top_k":10,"repetition_penalty":1.1,"stop":[],
            "character_id":"private","api_key":"private"
        })
    }

    #[test]
    fn standard_filters_options_and_resolves_token_limits() {
        let mut body = chat();
        normalize(&mut body, Mode::Standard).unwrap();
        assert_eq!(
            body,
            json!({
                "model":"org/model","messages":[{"role":"user","content":"Привет!"}],
                "stream":true,"stream_options":{"include_usage":true},
                "max_tokens":512,"temperature":0.75
            })
        );
        body["stream"] = json!(false);
        body["top_p"] = json!("invalid");
        body["logprobs"] = Value::Null;
        body["max_tokens"] = json!(0);
        body["max_completion_tokens"] = json!(123);
        normalize(&mut body, Mode::Standard).unwrap();
        assert_eq!(body["max_tokens"], 123);
        for key in [
            "stream_options",
            "top_p",
            "logprobs",
            "max_completion_tokens",
        ] {
            assert!(body.get(key).is_none());
        }
    }

    #[test]
    fn modern_selects_reasoning_limit_and_keeps_structured_output() {
        let mut body = chat();
        let schema = json!({"type":"json_schema","json_schema":{
            "name":"reply","strict":true,"schema":{"type":"object","properties":{"temperature":{"type":"string"}}}
        }});
        body["response_format"] = schema.clone();
        body["reasoning_effort"] = json!("high");
        body["verbosity"] = json!("low");
        body["stop"] = json!(["END"]);
        normalize(&mut body, Mode::Modern).unwrap();
        assert_eq!(body["response_format"], schema);
        assert_eq!(body["reasoning_effort"], "high");
        assert_eq!(body["verbosity"], "low");
        assert_eq!(body["max_completion_tokens"], 256);
        for key in ["max_tokens", "temperature", "stop"] {
            assert!(body.get(key).is_none());
        }
        let mut legacy = chat();
        legacy["max_completion_tokens"] = Value::Null;
        normalize(&mut legacy, Mode::Modern).unwrap();
        assert_eq!(legacy["max_completion_tokens"], 512);
    }

    #[test]
    fn minimal_keeps_only_core_fields_and_preserves_vision() {
        let mut body = chat();
        body["messages"][0]["content"] = json!([
            {"type":"text","text":"Что это?","id":11},
            {"type":"image_url","image_url":{"url":"data:image/png;base64,abc","detail":"high","id":42}}
        ]);
        normalize(&mut body, Mode::Minimal).unwrap();
        assert_eq!(
            body,
            json!({
                "model":"org/model","stream":true,"messages":[{"role":"user","content":[
                    {"type":"text","text":"Что это?"},
                    {"type":"image_url","image_url":{"url":"data:image/png;base64,abc","detail":"high"}}
                ]}]
            })
        );
        let error = normalize(&mut body, Mode::Plain).unwrap_err();
        assert!(error.contains("images"));
        assert!(!error.contains("base64"));
    }

    #[test]
    fn plain_combines_instructions_and_adjacent_turns_in_order() {
        let mut body = chat();
        body["messages"] = json!([
            {"role":"system","content":"Первое"},
            {"role":"user","content":[{"type":"text","text":"А"},{"type":"text","text":"Б"}]},
            {"role":"developer","content":"Второе"},
            {"role":"user","content":"В"},
            {"role":"assistant","content":"Г"},
            {"role":"assistant","content":"Д"},
            {"role":"user","content":"Е"}
        ]);
        normalize(&mut body, Mode::Plain).unwrap();
        assert_eq!(
            body,
            json!({
                "model":"org/model","stream":true,"messages":[
                    {"role":"system","content":"Первое\n\nВторое"},
                    {"role":"user","content":"АБ\n\nВ"},
                    {"role":"assistant","content":"Г\n\nД"},
                    {"role":"user","content":"Е"}
                ]
            })
        );
    }

    #[test]
    fn keeps_tool_history_with_null_content_and_rejects_lossy_conversion() {
        let mut body = chat();
        let messages = json!([
            {"role":"assistant","content":null,"reasoning_content":"thinking",
             "reasoning_details":[{"type":"reasoning.encrypted","data":"signature"}],
             "tool_calls":[
                {"type":"function","id":"abc","function":{"name":"ping","arguments":"{}"},
                 "extra_content":{"google":{"thought_signature":"abc123"}}}
            ]},
            {"role":"tool","tool_call_id":"abc","content":"ok"}
        ]);
        body["messages"] = messages.clone();
        normalize(&mut body, Mode::Standard).unwrap();
        assert_eq!(body["messages"], messages);
        normalize(&mut body, Mode::Modern).unwrap();
        assert_eq!(body["messages"], messages);
        assert!(normalize(&mut body, Mode::Plain).is_err());
    }

    #[test]
    fn text_only_mode_preserves_assistant_greeting_without_promoting_it() {
        let mut body = chat();
        let messages = json!([
            {"role":"assistant","content":"Hello!"},
            {"role":"user","content":"Hi."}
        ]);
        body["messages"] = messages.clone();
        normalize(&mut body, Mode::Plain).unwrap();
        assert_eq!(body["messages"], messages);
    }

    #[test]
    fn non_text_content_survives_standard_normalization() {
        let mut body = chat();
        body["messages"][0]["content"] = json!([
            {"type":"input_audio","input_audio":{"data":"AA==","format":"wav","private":true}},
            {"type":"file","file":{"file_id":"file-test","private":true}},
            {"type":"image_url","image_url":"https://example.test/a.jpg"}
        ]);
        normalize(&mut body, Mode::Standard).unwrap();
        assert_eq!(
            body["messages"][0]["content"],
            json!([
                {"type":"input_audio","input_audio":{"data":"AA==","format":"wav"}},
                {"type":"file","file":{"file_id":"file-test"}},
                {"type":"image_url","image_url":{"url":"https://example.test/a.jpg"}}
            ])
        );
    }

    #[test]
    fn invalid_role_stream_or_content_fails_without_exposing_text() {
        for mut body in [
            json!({}),
            json!({"model":"m","messages":[]}),
            json!({"model":"m","messages":[{"role":"secret","content":"secret"}]}),
            json!({"model":"m","messages":[{"role":"user","content":null}]}),
            json!({"model":"m","messages":[{"role":"user","content":"secret"}],"stream":"invalid"}),
        ] {
            assert!(!normalize(&mut body, Mode::Standard)
                .unwrap_err()
                .contains("secret"));
        }
    }

    #[test]
    fn mode_names_are_explicit_and_profiles_are_idempotent() {
        for name in ["standard", "modern", "minimal", "plain"] {
            let mode: Mode = serde_json::from_value(json!(name)).unwrap();
            let mut once = chat();
            normalize(&mut once, mode).unwrap();
            let mut twice = once.clone();
            normalize(&mut twice, mode).unwrap();
            assert_eq!(once, twice);
        }
        assert!(serde_json::from_value::<Mode>(json!("unknown")).is_err());
    }

    fn frames(response: Value) -> Vec<Value> {
        let sse = json_to_sse(&serde_json::to_vec(&response).unwrap()).unwrap();
        sse.strip_suffix("data: [DONE]\n\n")
            .unwrap()
            .split_terminator("\n\n")
            .map(|line| serde_json::from_str(line.strip_prefix("data: ").unwrap()).unwrap())
            .collect()
    }

    #[test]
    fn sse_separates_reasoning_output_finish_and_usage() {
        let text = "Первая строка\n\ndata: [DONE]\n\nВторая строка 🎈";
        let parts = frames(json!({
            "id":"a", "object":"chat.completion", "created":10,"model":"b",
            "choices":[{"index":3, "message":{
                "role":"assistant", "reasoning_content":"thinking", "content":text
            },"finish_reason":"length"}],
            "usage":{"total_tokens":12}
        }));
        assert_eq!(parts.len(), 4);
        for part in &parts {
            assert_eq!(part["object"], "chat.completion.chunk");
            assert_eq!(part["id"], "a");
            assert_eq!(part["model"], "b");
            assert_eq!(part["created"], 10);
        }
        assert_eq!(
            parts[0]["choices"][0]["delta"]["reasoning_content"],
            "thinking"
        );
        assert_eq!(parts[1]["choices"][0]["delta"]["content"], text);
        assert_eq!(parts[2]["choices"][0]["index"], 3);
        assert_eq!(parts[2]["choices"][0]["finish_reason"], "length");
        assert_eq!(parts[2]["choices"][0]["delta"], json!({}));
        assert_eq!(parts[3]["choices"], json!([]));
        assert_eq!(parts[3]["usage"]["total_tokens"], 12);
    }

    #[test]
    fn sse_indexes_multiple_choices_and_tool_calls() {
        let parts = frames(json!({"choices":[
            {"message":{"content":"hi"}},
            {"message":{"content":null,"tool_calls":[{"id":"a"},{"id":"b"}]},"finish_reason":"tool_calls"}
        ]}));
        assert_eq!(parts.len(), 2);
        assert_eq!(parts[0]["choices"][0]["delta"]["role"], "assistant");
        assert_eq!(parts[0]["choices"][1]["index"], 1);
        assert_eq!(parts[0]["choices"][1]["delta"]["tool_calls"][1]["index"], 1);
        assert_eq!(parts[1]["choices"][0]["finish_reason"], "stop");
        assert_eq!(parts[1]["choices"][1]["finish_reason"], "tool_calls");
    }

    #[test]
    fn sse_rejects_bad_responses_without_echoing_them() {
        for response in [
            "secret",
            r#"{"error":{"message":"secret"}}"#,
            r#"{"choices":[]}"#,
            r#"{"choices":[{"message":{}}]}"#,
            r#"{"choices":[{"text":"secret"}]}"#,
        ] {
            assert!(!json_to_sse(response.as_bytes())
                .unwrap_err()
                .contains("secret"));
        }
    }

    #[test]
    fn sse_preserves_filter_finish_even_if_content_is_null() {
        let parts = frames(json!({"choices":[
            {"message":{"content":null},"finish_reason":"content_filter"}
        ]}));
        assert_eq!(parts[1]["choices"][0]["finish_reason"], "content_filter");
    }
}
