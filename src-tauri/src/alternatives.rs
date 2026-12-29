//! Stateless, non-streaming adapters for providers without Chat Completions.
//! Inputs have already passed through the standard (Responses) or plain
//! (legacy Completions) Chat Completions profile.
use serde::Deserialize;
use serde_json::{json, Map, Value};

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Protocol {
    Responses,
    Completions,
}

type Object = Map<String, Value>;
const INVALID: &str = "The provider returned an unexpected response format.";
const TEXT_ONLY: &str = "Completions supports text messages only.";
const UNSUPPORTED: &str = "This format only supports conversations without tool calls.";
const NO_TEXT: &str = "The provider’s response contains no message text.";

impl Protocol {
    pub(crate) fn request(&self, mut chat: Value) -> Result<Value, &'static str> {
        let model = chat["model"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .ok_or("Enter a model ID.")?;
        if !chat["tools"].is_null() || !chat["functions"].is_null() {
            return Err(UNSUPPORTED);
        }
        let mut request = json!({"model":model, "stream":false});
        let limit = chat["max_completion_tokens"]
            .as_u64()
            .or_else(|| chat["max_tokens"].as_u64());
        let Value::Array(mut messages) = chat["messages"].take() else {
            return Err("Expected a messages array.");
        };
        if messages.is_empty() {
            return Err("There are no messages to send.");
        }
        for message in &messages {
            if !matches!(
                message["role"].as_str(),
                Some("user" | "assistant" | "system" | "developer")
            ) || ["tool_calls", "function_call", "audio", "refusal"]
                .iter()
                .any(|k| !message[k].is_null())
            {
                return Err(UNSUPPORTED);
            }
        }
        match self {
            Self::Responses => {
                request["store"] = false.into();
                for message in &mut messages {
                    responses_message(message)?;
                }
                request["input"] = Value::Array(messages);
                if let Some(tokens) = limit {
                    request["max_output_tokens"] = tokens.into();
                }
                if let Some(effort) = chat["reasoning_effort"].as_str() {
                    request["reasoning"] = json!({"effort":effort});
                }
            }
            Self::Completions => {
                let mut prompt = String::new();
                for message in messages {
                    let label = match message["role"].as_str() {
                        Some("system" | "developer") => "System: ",
                        Some("user") => "User: ",
                        Some("assistant") => "Assistant: ",
                        _ => return Err(UNSUPPORTED),
                    };
                    prompt.push_str(label);
                    prompt.push_str(message["content"].as_str().ok_or(TEXT_ONLY)?);
                    prompt.push_str("\n\n");
                }
                prompt.push_str("Assistant:");
                request["prompt"] = prompt.into();
                if let Some(tokens) = limit {
                    request["max_tokens"] = tokens.into();
                }
            }
        }
        Ok(request)
    }

    pub(crate) fn response(&self, response: &[u8]) -> Result<Value, &'static str> {
        let mut raw: Object = serde_json::from_slice(response).map_err(|_| INVALID)?;
        if raw.get("error").is_some_and(|e| !e.is_null()) {
            return Err("The provider returned an error.");
        }
        let mut chat = json!({"object":"chat.completion"});
        for key in ["id", "model", "system_fingerprint", "service_tier"] {
            if let Some(value) = raw.remove(key).filter(Value::is_string) {
                chat[key] = value;
            }
        }
        if let Some(created) = raw
            .get("created_at")
            .or_else(|| raw.get("created"))
            .and_then(Value::as_f64)
        {
            chat["created"] = (created as u64).into();
        }
        if let Some(Value::Object(mut usage)) = raw.remove("usage") {
            if *self == Self::Responses {
                for (from, to) in [
                    ("input_tokens", "prompt_tokens"),
                    ("output_tokens", "completion_tokens"),
                    ("input_tokens_details", "prompt_tokens_details"),
                    ("output_tokens_details", "completion_tokens_details"),
                ] {
                    if let Some(value) = usage.remove(from) {
                        usage.insert(to.into(), value);
                    }
                }
            }
            chat["usage"] = Value::Object(usage);
        }
        chat["choices"] = match self {
            Self::Responses => Value::Array(vec![response_choice(&raw)?]),
            Self::Completions => {
                let Some(Value::Array(mut choices)) = raw.remove("choices") else {
                    return Err(INVALID);
                };
                if choices.is_empty() {
                    return Err(NO_TEXT);
                }
                for (i, choice) in choices.iter_mut().enumerate() {
                    let index = choice["index"].as_u64().unwrap_or(i as u64);
                    let reason = choice["finish_reason"].as_str().unwrap_or("stop");
                    let text = choice["text"].as_str().ok_or(NO_TEXT)?;
                    if text.is_empty() && reason != "content_filter" {
                        return Err(NO_TEXT);
                    }
                    *choice = chat_choice(index, text, reason);
                }
                Value::Array(choices)
            }
        };
        Ok(chat)
    }
}

// Keep the order of instructions, turns and mixed content. Move data URLs
// directly into the new shape so there is no second copy of the image.
fn responses_message(message: &mut Value) -> Result<(), &'static str> {
    let user = message["role"] == "user";
    let object = message.as_object_mut().ok_or(UNSUPPORTED)?;
    object.retain(|key, _| matches!(key.as_str(), "role" | "content"));
    match object.get_mut("content") {
        Some(Value::String(_)) => Ok(()),
        Some(Value::Array(parts)) if !parts.is_empty() => {
            for part in parts {
                *part = match part["type"].as_str() {
                    Some("text") if part["text"].is_string() => {
                        let mut item = json!({"type":"input_text"});
                        item["text"] = part["text"].take();
                        item
                    }
                    Some("image_url") if user && part["image_url"]["url"].is_string() => {
                        let detail = part["image_url"]["detail"].as_str().unwrap_or("auto");
                        let mut item = json!({"type":"input_image", "detail":detail});
                        item["image_url"] = part["image_url"]["url"].take();
                        item
                    }
                    _ => return Err("The Responses format in Lens supports text and images only."),
                };
            }
            Ok(())
        }
        _ => Err("Expected message text or an array of content parts."),
    }
}

fn chat_choice(index: u64, text: &str, finish: &str) -> Value {
    json!({
        "index":index, "finish_reason":finish, "logprobs":null,
        "message":{"role":"assistant", "content":text}
    })
}

fn response_choice(raw: &Object) -> Result<Value, &'static str> {
    let finish = match raw.get("status").and_then(Value::as_str) {
        None | Some("completed") => "stop",
        Some("incomplete") => match raw
            .get("incomplete_details")
            .and_then(|d| d["reason"].as_str())
        {
            Some("max_output_tokens" | "max_messages") => "length",
            Some("content_filter") => "content_filter",
            _ => return Err("The provider did not finish generating a response."),
        },
        _ => return Err("The provider did not finish generating a response."),
    };
    let mut text = String::new();
    if let Some(Value::Array(output)) = raw.get("output") {
        for item in output {
            match item["type"].as_str() {
                Some("reasoning") => continue,
                Some("message") if item["role"].is_null() || item["role"] == "assistant" => {}
                _ => return Err(UNSUPPORTED),
            }
            for part in item["content"].as_array().ok_or(INVALID)? {
                let field = match part["type"].as_str() {
                    Some("output_text") => "text",
                    Some("refusal") => "refusal",
                    _ => return Err(INVALID),
                };
                text.push_str(part[field].as_str().ok_or(INVALID)?);
            }
        }
    } else if let Some(output) = raw.get("output_text").and_then(Value::as_str) {
        text.push_str(output);
    }
    if text.is_empty() && finish != "content_filter" {
        return Err(NO_TEXT);
    }
    Ok(chat_choice(0, &text, finish))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn response(protocol: Protocol, body: Value) -> Result<Value, &'static str> {
        protocol.response(&serde_json::to_vec(&body).unwrap())
    }

    #[test]
    fn protocols_deserialize_by_endpoint_name() {
        assert_eq!(
            serde_json::from_str::<Protocol>(r#""responses""#).unwrap(),
            Protocol::Responses
        );
        assert_eq!(
            serde_json::from_str::<Protocol>(r#""completions""#).unwrap(),
            Protocol::Completions
        );
        assert!(serde_json::from_str::<Protocol>(r#""custom""#).is_err());
    }

    #[test]
    fn responses_preserves_roles_and_ordered_image_parts_without_storing() {
        let body = Protocol::Responses.request(json!({
            "model":"v", "stream":true, "store":true, "max_tokens":123, "reasoning_effort":"low",
            "stream_options":{"include_usage":true}, "metadata":{"secret":"unused"},
            "messages":[
                {"role":"developer","content":"Be brief."},
                {"role":"assistant","content":"Hi."},
                {"role":"user","content":[
                    {"type":"image_url","image_url":{"url":"data:image/png;base64,abc"}},
                    {"type":"text","text":"Compare."},
                    {"type":"image_url","image_url":{"url":"https://example.test/a.jpg","detail":"high"}}
                ]}
            ]
        })).unwrap();
        assert_eq!(
            body,
            json!({
                "model":"v","stream":false,"store":false,"max_output_tokens":123,
                "reasoning":{"effort":"low"},
                "input":[
                    {"role":"developer","content":"Be brief."},
                    {"role":"assistant","content":"Hi."},
                    {"role":"user","content":[
                        {"type":"input_image","image_url":"data:image/png;base64,abc","detail":"auto"},
                        {"type":"input_text","text":"Compare."},
                        {"type":"input_image","image_url":"https://example.test/a.jpg","detail":"high"}
                    ]}
                ]
            })
        );
    }

    #[test]
    fn responses_extracts_only_visible_text_and_maps_usage_and_finish_reason() {
        let chat = response(Protocol::Responses, json!({
            "id":"r","model":"m","created_at":123.5,"status":"incomplete",
            "incomplete_details":{"reason":"max_output_tokens"},
            "output":[
                {"type":"reasoning","encrypted_content":"private"},
                {"type":"message","role":"assistant","content":[
                    {"type":"output_text","text":"Hello "},
                    {"type":"output_text","text":"there!"}
                ]}
            ],
            "usage":{"input_tokens":10,"output_tokens":5,"total_tokens":15,
                "input_tokens_details":{"cached_tokens":3},"output_tokens_details":{"reasoning_tokens":2}}
        })).unwrap();
        assert_eq!(
            chat,
            json!({
                "id":"r","model":"m","created":123,"object":"chat.completion",
                "choices":[{"index":0,"logprobs":null,"finish_reason":"length",
                            "message":{"role":"assistant","content":"Hello there!"}}],
                "usage":{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15,
                    "prompt_tokens_details":{"cached_tokens":3},"completion_tokens_details":{"reasoning_tokens":2}}
            })
        );
    }

    #[test]
    fn completions_serializes_text_turns_and_returns_each_choice() {
        let body = Protocol::Completions
            .request(json!({
                "model":"m","max_tokens":120,"stream":true,
                "messages":[
                    {"role":"system","content":"Guide."},
                    {"role":"user","content":"Hello!"},
                    {"role":"assistant","content":"Hi."},
                    {"role":"user","content":"How are you?"}
                ]
            }))
            .unwrap();
        assert_eq!(
            body,
            json!({
                "model":"m","stream":false,"max_tokens":120,
                "prompt":"System: Guide.\n\nUser: Hello!\n\nAssistant: Hi.\n\nUser: How are you?\n\nAssistant:"
            })
        );
        let chat = response(
            Protocol::Completions,
            json!({
                "object":"text_completion","model":"m","created":42,
                "choices":[{"index":2,"text":" Fine!","finish_reason":"stop"},
                           {"text":"Great","finish_reason":"length"}]
            }),
        )
        .unwrap();
        assert_eq!(chat["object"], "chat.completion");
        assert_eq!(chat["choices"][0]["index"], 2);
        assert_eq!(chat["choices"][0]["message"]["content"], " Fine!");
        assert_eq!(chat["choices"][1]["finish_reason"], "length");
    }

    #[test]
    fn responses_preserves_refusals_and_filters_without_fabricating_text() {
        let refusal = response(
            Protocol::Responses,
            json!({
                "status":"completed",
                "output":[{"type":"message","content":[{"type":"refusal","refusal":"No."}]}]
            }),
        )
        .unwrap();
        assert_eq!(refusal["choices"][0]["message"]["content"], "No.");
        let filtered = response(
            Protocol::Responses,
            json!({
                "status":"incomplete","incomplete_details":{"reason":"content_filter"},"output":[]
            }),
        )
        .unwrap();
        assert_eq!(filtered["choices"][0]["finish_reason"], "content_filter");
        assert_eq!(filtered["choices"][0]["message"]["content"], "");
        let direct = response(Protocol::Responses, json!({"output_text":"OK"})).unwrap();
        assert_eq!(direct["choices"][0]["message"]["content"], "OK");
        assert!(response(Protocol::Completions, json!({"choices":[{"text":""}]})).is_err());
    }

    #[test]
    fn unsupported_inputs_and_bad_replies_fail_without_echoing_content() {
        assert!(Protocol::Completions
            .request(json!({
                "model":"m","messages":[{"role":"user","content":[
                    {"type":"image_url","image_url":{"url":"secret"}}
                ]}]
            }))
            .is_err());
        for protocol in [Protocol::Responses, Protocol::Completions] {
            for content in [
                json!({"role":"tool","content":"secret"}),
                json!({"role":"user","content":[{"type":"input_audio"}]}),
            ] {
                let error = protocol
                    .request(json!({"model":"m","messages":[content]}))
                    .unwrap_err();
                assert!(!error.contains("secret"));
            }
            for reply in [
                "secret",
                r#"{"error":{"message":"secret"}}"#,
                r#"{"choices":[],"output":[]}"#,
            ] {
                assert!(!protocol
                    .response(reply.as_bytes())
                    .unwrap_err()
                    .contains("secret"));
            }
        }
        assert!(response(
            Protocol::Responses,
            json!({"status":"failed","output_text":"secret"})
        )
        .is_err());
        assert!(response(
            Protocol::Responses,
            json!({"output":[{"type":"function_call"}]})
        )
        .is_err());
    }
}
