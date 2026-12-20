//! The GitHub App REST client against a local fake API: App JWT -> installation token cache,
//! issue create/update/get, paginated issue listing, label creation and error classification.

use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use chacha20poly1305::aead::{Aead, AeadCore, KeyInit, OsRng};
use chacha20poly1305::{ChaCha20Poly1305, Key};
use orbit_server::github::client::{AppCredentials, GithubClient, GithubError};
use serde_json::{Value, json};

const KEY: &[u8; 32] = &[9u8; 32];
const TEST_PEM: &str = include_str!("fixtures/github_test_key.pem");

#[derive(Default)]
struct Fake {
    token_requests: AtomicUsize,
    requests: Mutex<Vec<(String, String)>>,
    bodies: Mutex<HashMap<String, Value>>,
    labels: Mutex<Vec<String>>,
}

fn encrypt_for_test(value: &str) -> Vec<u8> {
    let cipher = ChaCha20Poly1305::new(Key::from_slice(KEY));
    let nonce = ChaCha20Poly1305::generate_nonce(&mut OsRng);
    let mut encrypted = nonce.to_vec();
    encrypted.extend(cipher.encrypt(&nonce, value.as_bytes()).unwrap());
    encrypted
}

fn credentials() -> AppCredentials {
    AppCredentials {
        app_id: 77,
        private_key_encrypted: encrypt_for_test(TEST_PEM),
    }
}

fn require_bearer(headers: &HeaderMap, expected: &str) -> Result<(), Response> {
    let authorization = headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("");
    let value = authorization.strip_prefix("Bearer ").unwrap_or("");
    if value == expected {
        Ok(())
    } else {
        Err((StatusCode::UNAUTHORIZED, "bad credentials").into_response())
    }
}

fn record(fake: &Fake, method: &str, path: &str) {
    fake.requests
        .lock()
        .unwrap()
        .push((method.to_owned(), path.to_owned()));
}

fn issue(number: i64, title: &str, state: &str, pull_request: bool) -> Value {
    let mut issue = json!({
        "number": number,
        "title": title,
        "body": "Body",
        "state": state,
        "state_reason": null,
        "html_url": format!("https://github.com/owner/repo/issues/{number}"),
        "labels": [{ "name": "Orbit" }],
        "updated_at": "2026-11-08T00:00:00Z"
    });
    if pull_request {
        issue["pull_request"] = json!({"url": "https://api.github.com/repos/owner/repo/pulls/2"});
    }
    issue
}

async fn installation_token(State(fake): State<Arc<Fake>>, headers: HeaderMap) -> Response {
    let authorization = headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("");
    let jwt = authorization.strip_prefix("Bearer ").unwrap_or("");
    if jwt.split('.').count() != 3 {
        return (StatusCode::UNAUTHORIZED, "bad jwt").into_response();
    }
    fake.token_requests.fetch_add(1, Ordering::SeqCst);
    Json(json!({ "token": "ghs_test" })).into_response()
}

async fn create_issue(
    State(fake): State<Arc<Fake>>,
    Path((owner, repo)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    if let Err(response) = require_bearer(&headers, "ghs_test") {
        return response;
    }
    let path = format!("/repos/{owner}/{repo}/issues");
    record(&fake, "POST", &path);
    fake.bodies.lock().unwrap().insert(path, body);
    (
        StatusCode::CREATED,
        Json(issue(12, "Created title", "open", false)),
    )
        .into_response()
}

async fn get_issue(
    State(fake): State<Arc<Fake>>,
    Path((owner, repo, number)): Path<(String, String, i64)>,
) -> Response {
    let path = format!("/repos/{owner}/{repo}/issues/{number}");
    record(&fake, "GET", &path);
    if owner == "forbidden" {
        return (StatusCode::FORBIDDEN, "missing permission").into_response();
    }
    if owner == "limited" {
        return (
            StatusCode::TOO_MANY_REQUESTS,
            [(header::RETRY_AFTER, "12")],
            "slow down",
        )
            .into_response();
    }
    Json(issue(number, "Existing title", "open", false)).into_response()
}

async fn patch_issue(
    State(fake): State<Arc<Fake>>,
    Path((owner, repo, number)): Path<(String, String, i64)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    if let Err(response) = require_bearer(&headers, "ghs_test") {
        return response;
    }
    let path = format!("/repos/{owner}/{repo}/issues/{number}");
    record(&fake, "PATCH", &path);
    fake.bodies.lock().unwrap().insert(path, body);
    Json(issue(number, "Updated title", "closed", false)).into_response()
}

async fn list_issues(
    State(fake): State<Arc<Fake>>,
    Path((owner, repo)): Path<(String, String)>,
    Query(query): Query<HashMap<String, String>>,
    headers: HeaderMap,
) -> Response {
    if let Err(response) = require_bearer(&headers, "ghs_test") {
        return response;
    }
    let path = format!("/repos/{owner}/{repo}/issues");
    record(&fake, "GET", &path);
    if query.get("page").map(String::as_str) == Some("2") {
        return Json(json!([issue(3, "Second page", "open", false)])).into_response();
    }
    let mut response = Json(json!([
        issue(1, "First issue", "open", false),
        issue(2, "A pull request", "open", true)
    ]))
    .into_response();
    response.headers_mut().insert(
        header::LINK,
        "<issues?page=2>; rel=\"next\"".parse().unwrap(),
    );
    response
}

async fn get_label(
    State(fake): State<Arc<Fake>>,
    Path((owner, repo, label)): Path<(String, String, String)>,
) -> Response {
    let path = format!("/repos/{owner}/{repo}/labels/{label}");
    record(&fake, "GET", &path);
    if fake
        .labels
        .lock()
        .unwrap()
        .iter()
        .any(|name| name == &label)
    {
        Json(json!({ "name": label })).into_response()
    } else {
        (StatusCode::NOT_FOUND, "not found").into_response()
    }
}

async fn create_label(
    State(fake): State<Arc<Fake>>,
    Path((owner, repo)): Path<(String, String)>,
    Json(body): Json<Value>,
) -> Response {
    let path = format!("/repos/{owner}/{repo}/labels");
    record(&fake, "POST", &path);
    let name = body["name"].as_str().unwrap_or("").to_owned();
    if fake
        .labels
        .lock()
        .unwrap()
        .iter()
        .any(|existing| existing == &name)
    {
        return (
            StatusCode::UNPROCESSABLE_ENTITY,
            Json(json!({"message": "Validation Failed", "errors": [{"code": "already_exists"}]})),
        )
            .into_response();
    }
    fake.labels.lock().unwrap().push(name);
    (StatusCode::CREATED, Json(json!({"name": body["name"]}))).into_response()
}

async fn serve() -> (u16, Arc<Fake>) {
    let fake = Arc::new(Fake::default());
    let app = Router::new()
        .route(
            "/app/installations/{installation_id}/access_tokens",
            post(installation_token),
        )
        .route(
            "/repos/{owner}/{repo}/issues",
            get(list_issues).post(create_issue),
        )
        .route(
            "/repos/{owner}/{repo}/issues/{number}",
            get(get_issue).patch(patch_issue),
        )
        .route("/repos/{owner}/{repo}/labels", post(create_label))
        .route("/repos/{owner}/{repo}/labels/{label}", get(get_label))
        .with_state(fake.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    (port, fake)
}

#[tokio::test]
async fn github_client_creates_updates_and_lists_issues_with_cached_tokens() {
    let (port, fake) = serve().await;
    let client = GithubClient::with_base_url(&format!("http://127.0.0.1:{port}"))
        .unwrap()
        .with_app_key(Some(*KEY));
    let app = credentials();

    let created = client
        .create_issue(
            &app,
            1234,
            "owner/repo",
            "Created title",
            "Created body",
            &["Orbit".to_owned()],
        )
        .await
        .unwrap();
    assert_eq!(created.number, 12);
    assert_eq!(fake.token_requests.load(Ordering::SeqCst), 1);

    let body = fake
        .bodies
        .lock()
        .unwrap()
        .get("/repos/owner/repo/issues")
        .cloned()
        .unwrap();
    assert_eq!(body["title"], "Created title");
    assert_eq!(body["body"], "Created body");
    assert_eq!(body["labels"], json!(["Orbit"]));

    let existing = client
        .get_issue(&app, 1234, "owner/repo", 12)
        .await
        .unwrap();
    assert_eq!(existing.number, 12);
    assert_eq!(fake.token_requests.load(Ordering::SeqCst), 1);

    let updated = client
        .update_issue(
            &app,
            1234,
            "owner/repo",
            12,
            "Updated title",
            "Updated body",
            "closed",
            Some("completed"),
        )
        .await
        .unwrap();
    assert_eq!(updated.state, "closed");
    let patch = fake
        .bodies
        .lock()
        .unwrap()
        .get("/repos/owner/repo/issues/12")
        .cloned()
        .unwrap();
    assert_eq!(patch["state"], "closed");
    assert_eq!(patch["state_reason"], "completed");

    let first = client
        .repository_issues_url("owner/repo", None, false)
        .unwrap();
    assert_eq!(first.query(), Some("per_page=100&state=open"));
    let page = client
        .list_issues_page(&app, 1234, first.as_str())
        .await
        .unwrap();
    assert_eq!(page.issues.len(), 2);
    assert!(page.issues[1].is_pull_request());
    let next = page.next.unwrap();
    assert!(next.contains("page=2"));
    let second = client.list_issues_page(&app, 1234, &next).await.unwrap();
    assert_eq!(second.issues[0].number, 3);
    assert!(second.next.is_none());

    let labelled = client
        .repository_issues_url("owner/repo", Some("Orbit"), true)
        .unwrap();
    assert_eq!(
        labelled.query(),
        Some("per_page=100&state=all&labels=Orbit")
    );
}

#[tokio::test]
async fn github_client_ensures_labels_and_classifies_errors() {
    let (port, fake) = serve().await;
    let client = GithubClient::with_base_url(&format!("http://127.0.0.1:{port}"))
        .unwrap()
        .with_app_key(Some(*KEY));
    let app = credentials();

    client
        .ensure_label(&app, 1234, "owner/repo", "Orbit")
        .await
        .unwrap();
    assert_eq!(*fake.labels.lock().unwrap(), vec!["Orbit".to_owned()]);
    // A second call takes the existing-label path and does not create another.
    client
        .ensure_label(&app, 1234, "owner/repo", "Orbit")
        .await
        .unwrap();
    assert_eq!(fake.labels.lock().unwrap().len(), 1);

    let forbidden = client
        .get_issue(&app, 1234, "forbidden/repo", 1)
        .await
        .unwrap_err();
    assert!(matches!(forbidden, GithubError::Permission));
    assert!(!forbidden.is_retryable());

    let limited = client
        .get_issue(&app, 1234, "limited/repo", 1)
        .await
        .unwrap_err();
    assert!(matches!(limited, GithubError::RateLimited { .. }));
    assert!(limited.is_retryable());
}
