//! Stateless Streamable HTTP transport for the MCP status tool. It binds to loopback only and
//! returns JSON responses directly; MoyuCat never needs server-initiated messages or SSE streams.

use crate::mcp;
use serde_json::{json, Value};
use std::io::{Cursor, Read};
use tiny_http::{Header, Method, Request, Response, Server, StatusCode};

pub const MCP_HTTP_PORT: u16 = 27422;
pub const MCP_HTTP_URL: &str = "http://127.0.0.1:27422/mcp";
const MAX_BODY_BYTES: u64 = 64 * 1024;
const SUPPORTED_VERSIONS: [&str; 3] = ["2025-03-26", "2025-06-18", "2025-11-25"];

fn header<'a>(request: &'a Request, name: &'static str) -> Option<&'a str> {
    request
        .headers()
        .iter()
        .find(|header| header.field.equiv(name))
        .map(|header| header.value.as_str())
}

fn response(status: u16, content_type: Option<&str>, body: String) -> Response<Cursor<Vec<u8>>> {
    let mut response = Response::from_data(body.into_bytes()).with_status_code(StatusCode(status));
    if let Some(content_type) = content_type {
        response.add_header(Header::from_bytes("Content-Type", content_type).unwrap());
    }
    response
}

fn json_response(status: u16, body: String) -> Response<Cursor<Vec<u8>>> {
    response(status, Some("application/json; charset=utf-8"), body)
}

fn json_error(status: u16, code: i64, message: &str) -> Response<Cursor<Vec<u8>>> {
    json_response(
        status,
        json!({
            "jsonrpc": "2.0",
            "id": Value::Null,
            "error": { "code": code, "message": message }
        })
        .to_string(),
    )
}

fn allowed_origin(value: &str) -> bool {
    matches!(
        value,
        "http://127.0.0.1:27422" | "http://localhost:27422"
    )
}

fn validate_host_and_origin(request: &Request) -> bool {
    let host_ok = header(request, "Host")
        .map(|host| {
            matches!(
                host,
                "127.0.0.1:27422" | "localhost:27422" | "127.0.0.1:27422." | "localhost:27422."
            )
        })
        .unwrap_or(false);
    let origin_ok = header(request, "Origin").map(allowed_origin).unwrap_or(true);
    host_ok && origin_ok
}

fn handle_request(mut request: Request) {
    if !validate_host_and_origin(&request) {
        let _ = request.respond(json_error(403, -32000, "Invalid Host or Origin"));
        return;
    }
    if request.url() != "/mcp" {
        let _ = request.respond(json_error(404, -32601, "Not found"));
        return;
    }
    if request.method() == &Method::Get || request.method() == &Method::Delete {
        let mut denied = response(405, None, String::new());
        denied.add_header(Header::from_bytes("Allow", "POST").unwrap());
        let _ = request.respond(denied);
        return;
    }
    if request.method() != &Method::Post {
        let _ = request.respond(json_error(405, -32600, "Only POST is supported"));
        return;
    }

    let content_type_ok = header(&request, "Content-Type")
        .map(|value| {
            value
                .split(';')
                .next()
                .map(|part| part.trim().eq_ignore_ascii_case("application/json"))
                .unwrap_or(false)
        })
        .unwrap_or(false);
    if !content_type_ok {
        let _ = request.respond(json_error(415, -32600, "Content-Type must be application/json"));
        return;
    }
    let length_ok = header(&request, "Content-Length")
        .map(|value| value.parse::<u64>().map(|length| length <= MAX_BODY_BYTES).unwrap_or(false))
        .unwrap_or(true);
    if !length_ok {
        let _ = request.respond(json_error(413, -32600, "Request body is too large"));
        return;
    }
    let accept_ok = header(&request, "Accept")
        .map(|value| {
            value.contains("application/json")
                || value.contains("text/event-stream")
                || value.contains("*/*")
        })
        .unwrap_or(true);
    if !accept_ok {
        let _ = request.respond(json_error(406, -32600, "Accept must include application/json"));
        return;
    }
    if let Some(version) = header(&request, "MCP-Protocol-Version") {
        if !SUPPORTED_VERSIONS.contains(&version) {
            let _ = request.respond(json_error(400, -32600, "Unsupported MCP protocol version"));
            return;
        }
    }

    let mut body = Vec::new();
    let too_large = request
        .as_reader()
        .take(MAX_BODY_BYTES + 1)
        .read_to_end(&mut body)
        .map(|length| length as u64 > MAX_BODY_BYTES)
        .unwrap_or(true);
    if too_large {
        let _ = request.respond(json_error(413, -32600, "Request body is too large"));
        return;
    }
    let parsed = serde_json::from_slice::<serde_json::Value>(&body);
    let value = match parsed {
        Ok(value) if value.is_object() => value,
        Ok(_) => {
            let _ = request.respond(json_error(400, -32600, "JSON-RPC request must be an object"));
            return;
        }
        Err(error) => {
            let message = format!("Parse error: {error}");
            let _ = request.respond(json_response(
                400,
                json!({
                    "jsonrpc": "2.0",
                    "id": null,
                    "error": { "code": -32700, "message": message }
                })
                .to_string(),
            ));
            return;
        }
    };

    match mcp::handle(&value, true) {
        Some(reply) => {
            let _ = request.respond(json_response(200, reply.to_string()));
        }
        None => {
            let _ = request.respond(response(202, None, String::new()));
        }
    }
}

/// Bind may fail when another MoyuCat instance already owns the port. That instance serves the
/// endpoint, so this is intentionally a benign no-op for the rest of the application.
pub fn serve() -> std::io::Result<()> {
    let server = Server::http(format!("127.0.0.1:{MCP_HTTP_PORT}"))
        .map_err(|error| std::io::Error::other(error.to_string()))?;
    // Validate the address rather than trusting the literal above if the bind is ever refactored.
    if !server
        .server_addr()
        .to_ip()
        .map(|address| address.ip().is_loopback())
        .unwrap_or(false)
    {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "MCP HTTP must bind to loopback only",
        ));
    }
    for request in server.incoming_requests() {
        std::thread::spawn(move || handle_request(request));
    }
    Ok(())
}
