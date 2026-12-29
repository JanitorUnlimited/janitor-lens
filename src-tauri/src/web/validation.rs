// Lens sends a URL to an extraction service. No request from the app follows
// that URL, including during validation. Apply the same rules to source cards.
use url::{Host, Url};

fn private_domain(host: &str) -> bool {
    !host.contains('.')
        || host.len() > 253
        || host.split('.').any(|s| {
            s.is_empty()
                || s.len() > 63
                || s.starts_with('-')
                || s.ends_with('-')
                || !s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
        || [
            ".local",
            ".localhost",
            ".localdomain",
            ".internal",
            ".lan",
            ".home",
            ".arpa",
            ".onion",
            ".invalid",
            ".test",
            ".corp",
            ".intranet",
            ".nip.io",
            ".sslip.io",
        ]
        .iter()
        .any(|s| host.ends_with(s))
}

fn sensitive_key(key: &str) -> bool {
    let name = key.to_ascii_lowercase().replace(['-', '_', '.'], "");
    [
        "token",
        "secret",
        "password",
        "signature",
        "credential",
        "apikey",
        "auth",
        "session",
        "bearer",
        "jwt",
        "xamz",
        "xgoog",
    ]
    .iter()
    .any(|s| name.contains(s))
        || matches!(
            name.as_str(),
            "code" | "key" | "sig" | "sid" | "pwd" | "pass"
        )
}

fn credential(text: &str) -> bool {
    let s = text.to_ascii_lowercase();
    s.contains("bearer ")
        || s.contains("-----begin ")
        || s.split([' ', '/', '=', ':', '?', '&', '"', '\''])
            .any(|word| {
                word.len() > 16
                    && ["sk-", "tvly-", "aiza", "ghp_", "github_pat_"]
                        .iter()
                        .any(|prefix| word.starts_with(prefix))
            })
}

pub(crate) fn public_url(raw: &str) -> Option<String> {
    if raw.len() > 2048
        || !raw.get(..8)?.eq_ignore_ascii_case("https://")
        || raw.contains(['\\', '@'])
        || raw.chars().any(|c| c.is_control() || c.is_whitespace())
        || credential(raw)
    {
        return None;
    }
    let mut url = Url::parse(raw).ok()?;
    let Some(Host::Domain(host)) = url.host() else {
        return None;
    };
    if private_domain(host)
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return None;
    }
    // Check percent-encoded paths as well as query names and values. This
    // rejects obvious secret-bearing links but cannot identify a private
    // document by an opaque URL, so the user controls link reading.
    let path = url.path().to_ascii_lowercase();
    if [
        "/reset-password/",
        "/password-reset/",
        "/oauth/callback",
        "/magic-link/",
    ]
    .iter()
    .any(|part| path.contains(part))
        || url::form_urlencoded::parse(path.as_bytes()).any(|(key, value)| {
            credential(&key) || credential(&value) || key.contains('@') || value.contains('@')
        })
    {
        return None;
    }
    url.set_fragment(None);
    if url.query().is_some() {
        let mut pairs = Vec::new();
        for (key, value) in url.query_pairs() {
            let name = key.to_ascii_lowercase();
            if name.starts_with("utm_")
                || matches!(
                    name.as_str(),
                    "gclid" | "dclid" | "msclkid" | "fbclid" | "mc_cid" | "mc_eid" | "igshid"
                )
            {
                continue;
            }
            if sensitive_key(&name)
                || value.contains("://")
                || value.contains('@')
                || credential(&value)
            {
                return None;
            }
            pairs.push((key.into_owned(), value.into_owned()));
        }
        url.set_query(None);
        if !pairs.is_empty() {
            url.query_pairs_mut().extend_pairs(pairs);
        }
    }
    (url.as_str().len() <= 2048).then(|| url.to_string())
}

pub(super) fn query(raw: &str) -> Option<String> {
    if raw.is_empty()
        || raw.chars().count() > 256
        || raw.chars().any(char::is_control)
        || raw.contains(['@', '<', '>'])
        || raw.contains("://")
        || raw.to_ascii_lowercase().contains("www.")
        || raw.contains("{{")
        || credential(raw)
        || raw
            .split_whitespace()
            .any(|s| s.split_once('=').is_some_and(|(k, _)| sensitive_key(k)))
    {
        return None;
    }
    let value = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    (!value.is_empty()).then_some(value)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_https_domain_urls_without_private_data_survive() {
        for raw in [
            "file:///tmp/foo",
            "http://example.com/",
            "https://127.0.0.1/",
            "https://2130706433/",
            "https://[::1]/",
            "https://169.254.169.254/latest",
            "https://host.internal./",
            "https://localhost/",
            "https://xyz.localhost/",
            "https://home.lan/",
            "https://shell.local/",
            "https://foo.onion/",
            "https://example.com:8765/",
            "https://user:pass@example.com/",
            "https://example.com/?X-Amz-Signature=123",
            "https://example.com/?access%5Ftoken=value",
            "https://example.com/?api-key=secret",
            "https://example.com/?u=https%3A%2F%2Finternal",
            "https://example.com/secret/%73k-1234567890123456789",
            "https://example.com/path/user%40domain.org",
            "https://example.com/reset-password/abc",
            "https://example.com/\n",
        ] {
            assert!(public_url(raw).is_none(), "{raw}");
        }
        for (raw, expected) in [
            ("https://example.com", "https://example.com/"),
            (
                "HTTPS://en.wikipedia.org/wiki/Kyoto#History",
                "https://en.wikipedia.org/wiki/Kyoto",
            ),
            (
                "https://example.com/?lang=en&UTM_source=one&fbclid=z",
                "https://example.com/?lang=en",
            ),
        ] {
            let actual = public_url(raw).unwrap();
            assert_eq!(actual, expected);
            assert_eq!(public_url(&actual), Some(actual));
        }
    }

    #[test]
    fn only_short_search_terms_are_eligible() {
        assert_eq!(query("  Kyoto   京町家  ").as_deref(), Some("Kyoto 京町家"));
        for term in [
            "",
            "   ",
            "Hello\nworld",
            "https://example.com",
            "www.example.org/query",
            "a@b.com",
            "{{image:abc}}",
            "api_key=example",
            "Bearer abc",
            "tvly-1234567890123456789",
        ] {
            assert!(query(term).is_none());
        }
        assert!(query(&"x".repeat(257)).is_none());
    }
}
