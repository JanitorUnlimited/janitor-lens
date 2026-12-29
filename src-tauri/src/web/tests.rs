use super::*;

fn lookup(provider: Provider, read: bool) -> Lookup {
    Lookup {
        chat: "synthetic_chat".into(),
        provider,
        op: if read {
            Operation::Read {
                url: "https://example.com/".into(),
            }
        } else {
            Operation::Search {
                query: "Kyoto traditional wooden townhouses architecture".into(),
            }
        },
    }
}

#[test]
fn only_validated_search_or_read_parameters_go_to_the_chosen_service() {
    for (provider, read, endpoint, header) in [
        (
            Provider::Keenable,
            false,
            "https://api.keenable.ai/v1/search/public",
            "x-keenable-title",
        ),
        (
            Provider::Keenable,
            true,
            "https://api.keenable.ai/v1/fetch/public",
            "x-keenable-title",
        ),
        (
            Provider::Tavily,
            false,
            "https://api.tavily.com/search",
            "x-tavily-access-mode",
        ),
        (
            Provider::Tavily,
            true,
            "https://api.tavily.com/extract",
            "x-tavily-access-mode",
        ),
    ] {
        let request = lookup(provider, read)
            .request(CLIENT.as_ref().unwrap())
            .build()
            .unwrap();
        assert_eq!(request.url().as_str(), endpoint);
        assert!(!request.headers().contains_key("authorization"));
        assert!(!request.headers().contains_key("cookie"));
        assert!(request.headers().contains_key(header));
        let body: Value =
            serde_json::from_slice(request.body().unwrap().as_bytes().unwrap()).unwrap();
        assert!(!body.to_string().contains("synthetic_chat"));
        if read {
            assert_eq!(body["urls"], json!(["https://example.com/"]));
            assert!(body.get("query").is_none());
        } else {
            assert_eq!(body["max_results"], 3);
            assert!(body["query"].as_str().unwrap().starts_with("Kyoto"));
            assert!(body.get("urls").is_none());
        }
    }
    assert!(serde_json::from_value::<Operation>(
        json!({"type":"read","url":"https://example.com","credential":"hidden"})
    )
    .is_err());
}

#[test]
fn malformed_or_private_sources_are_omitted_and_content_is_bounded() {
    let data = json!({"results":[
        {"url":"https://127.0.0.1/","snippet":"private"},
        {"url":"https://example.org/","snippet":"  "},
        {"url":"https://example.org/","snippet":"failed","error":{"message":"blocked"}},
        {"url":"https://example.org/?utm_source=site","snippet":"A\n B","title":"  T\u{200b}itle"},
        {"url":"https://example.org/","snippet":"duplicate"},
        {"url":"https://example.com/","snippet":"京".repeat(2000)},
        {"url":"https://example.org/b","snippet":"other"},
        {"url":"https://example.org/c","snippet":"fourth"}
    ]});
    let search = lookup(Provider::Keenable, false);
    let sources = search.sources(&data).unwrap();
    assert_eq!(sources.len(), 3);
    assert_eq!(sources[0].url, "https://example.org/");
    assert_eq!(sources[0].title, "Title");
    assert_eq!(sources[0].text, "A B");
    assert_eq!(sources[1].text.chars().count(), 900);
    assert_eq!(sources[1].title, "example.com");
    assert!(search.sources(&json!({"results":[]})).is_err());
    let data = json!({"results":[{"url":"https://example.com","content":"compact","raw_content":"😀".repeat(13000)}]});
    assert_eq!(
        lookup(Provider::Keenable, true).sources(&data).unwrap()[0].text,
        "compact"
    );
    assert_eq!(
        lookup(Provider::Tavily, false).sources(&data).unwrap()[0].text,
        "compact"
    );
    let read = lookup(Provider::Tavily, true);
    assert_eq!(read.sources(&data).unwrap()[0].text.chars().count(), 12000);
    assert!(read
        .sources(&json!({"results":[],"failed_results":[{"url":"https://example.com/"}]}))
        .is_err());
}

#[test]
fn cache_is_bounded_and_scoped_by_chat_provider_and_operation() {
    let mut data = Cache::default();
    let same = || lookup(Provider::Keenable, false);
    let other = || Lookup {
        chat: "other".into(),
        ..same()
    };
    data.put(same(), &[], 0);
    assert!(data.get(&same()).unwrap().cached);
    assert!(data.get(&other()).is_none());
    assert!(data.get(&lookup(Provider::Tavily, false)).is_none());
    assert!(data.get(&lookup(Provider::Keenable, true)).is_none());
    data.put(other(), &[], 0);
    data.clear("synthetic_chat");
    data.put(same(), &[], 0); // delayed callback
    assert!(data.get(&same()).is_none());
    assert!(data.get(&other()).is_some());
    data.entries.clear();
    data.put(other(), &[], 0); // An unrelated clear must not reject this chat's pending request.
    assert!(data.get(&other()).is_some());
    data.entries[0].0 -= TTL;
    assert!(data.get(&other()).is_none());
    for i in 0..CAPACITY + 1 {
        data.put(
            Lookup {
                chat: i.to_string(),
                ..same()
            },
            &[],
            data.generation,
        );
    }
    assert_eq!(data.entries.len(), CAPACITY);
    assert_eq!(data.entries[0].1.chat, "1");
}

#[tokio::test]
#[ignore = "explicit live test with synthetic data only"]
async fn live_keenable() {
    for read in [false, true] {
        let results = lookup(Provider::Keenable, read).fetch().await.unwrap();
        assert!(!results.is_empty());
        eprintln!(
            "Keenable read={read}, {} sources, first length {}",
            results.len(),
            results[0].text.chars().count()
        );
    }
}

#[tokio::test]
#[ignore = "explicit live test with synthetic data only"]
async fn live_tavily() {
    for read in [false, true] {
        let results = lookup(Provider::Tavily, read).fetch().await.unwrap();
        assert!(!results.is_empty());
        eprintln!(
            "Tavily read={read}, {} sources, first length {}",
            results.len(),
            results[0].text.chars().count()
        );
    }
}
