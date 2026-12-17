//! Local bridge from AI clients to the pet renderer. Deliberately dependency-free: a single
//! loopback TCP socket carries one JSON line per event, and the CLI entry point is a one-shot
//! client that connects, writes, and exits. Both MCP transports forward through this socket.
//!
//! The renderer owns all behaviour; this module only forwards. It never touches key hooks or
//! settings, so an AI event travels the same `listen("pet-agent-event")` path a test trigger does.

use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use tauri::{AppHandle, Emitter};

/// Loopback port for agent events. 27421 sits next to nothing in common dev tooling.
pub const AGENT_PORT: u16 = 27421;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentEvent {
    pub status: String,
    #[serde(default)]
    pub text: Option<String>,
    #[serde(default)]
    pub session: Option<String>,
    #[serde(default)]
    pub source: Option<String>,
}

/// Emit one event to the pet window. Called by both the TCP server and the Tauri command.
pub fn emit(app: &AppHandle, event: &AgentEvent) {
    let _ = app.emit_to("main", "pet-agent-event", event);
}

/// Accept JSON lines on loopback forever, forwarding each to the renderer. A malformed line is
/// dropped rather than killing the listener, so one bad client cannot sever the bridge.
pub fn serve(app: AppHandle) -> std::io::Result<()> {
    let listener = TcpListener::bind(("127.0.0.1", AGENT_PORT))?;
    for stream in listener.incoming() {
        let Ok(stream) = stream else { continue };
        let app = app.clone();
        std::thread::spawn(move || {
            let mut reader = BufReader::new(stream);
            let mut line = String::new();
            if reader.read_line(&mut line).is_err() {
                return;
            }
            if let Ok(event) = serde_json::from_str::<AgentEvent>(line.trim()) {
                emit(&app, &event);
            }
        });
    }
    Ok(())
}

/// One-shot CLI client: `moyucat --agent-event '{"status":"working"}'`. Returns false when there
/// is no running pet to receive it, so main.rs can decide whether to start the full app.
pub fn send_cli(json: &str) -> bool {
    let Ok(mut stream) = TcpStream::connect(("127.0.0.1", AGENT_PORT)) else {
        return false;
    };
    let _ = stream.write_all(json.as_bytes());
    let _ = stream.write_all(b"\n");
    let _ = stream.flush();
    true
}
