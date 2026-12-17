//! Native client-hook entry point. The host writes one JSON payload to stdin; this process
//! translates the lifecycle event and forwards it through the same loopback bridge as MCP.
//! It never writes to stdout, so hook output cannot interfere with the host's command protocol.

use crate::agent::{send_cli, AgentEvent};
use serde_json::{json, Value};
use std::io::{self, IsTerminal, Read};

const MAX_PAYLOAD: u64 = 512 * 1024;

pub fn run_cli(args: &[String]) {
    let Some(event) = read_event(args) else { return };
    let Ok(payload) = serde_json::to_string(&event) else { return };
    let _ = send_cli(&payload);
}

fn read_event(args: &[String]) -> Option<AgentEvent> {
    let mut source = None;
    let mut session = None;
    let mut event_hint = None;
    let mut text_hint = None;
    let mut positional = None;
    let mut index = 1;
    while index < args.len() {
        match args[index].as_str() {
            "--hook" => {}
            "--source" if index + 1 < args.len() => source = Some(args[index + 1].clone()),
            "--session" if index + 1 < args.len() => session = Some(args[index + 1].clone()),
            "--event" | "--status" if index + 1 < args.len() => {
                event_hint = Some(args[index + 1].clone())
            }
            "--text" | "--message" if index + 1 < args.len() => {
                text_hint = Some(args[index + 1].clone())
            }
            value if value.trim_start().starts_with('{') => positional = Some(value.to_string()),
            _ => {}
        }
        if matches!(args[index].as_str(), "--source" | "--session" | "--event" | "--status" | "--text" | "--message") {
            index += 1;
        }
        index += 1;
    }

    let payload = if let Some(value) = positional {
        serde_json::from_str(&value).ok()?
    } else if event_hint.is_none() && !io::stdin().is_terminal() {
        let mut bytes = Vec::new();
        io::stdin().take(MAX_PAYLOAD + 1).read_to_end(&mut bytes).ok()?;
        if bytes.len() as u64 > MAX_PAYLOAD {
            return None;
        }
        serde_json::from_slice(&bytes).ok()?
    } else {
        json!({})
    };
    parse_event(&payload, source.as_deref(), session.as_deref(), event_hint.as_deref(), text_hint.as_deref())
}

pub fn parse_event(
    payload: &Value,
    source: Option<&str>,
    session: Option<&str>,
    event_hint: Option<&str>,
    text_hint: Option<&str>,
) -> Option<AgentEvent> {
    let source = source
        .or_else(|| payload.get("source").and_then(Value::as_str))
        .unwrap_or("AI");
    let session = session
        .or_else(|| {
            ["session", "sessionName", "session_name", "session_id", "sessionId", "thread_id", "threadId", "conversation_id", "conversationId"]
                .iter()
                .find_map(|key| payload.get(*key).and_then(Value::as_str))
        })
        .unwrap_or(source);
    let event = event_hint.or_else(|| {
        ["hookEventName", "hook_event_name", "agent_action_name", "event", "type"]
            .iter()
            .find_map(|key| payload.get(*key).and_then(Value::as_str))
    })?;
    let tool = ["toolCall", "tool_name", "toolName", "tool"]
        .iter()
        .find_map(|key| {
            let value = payload.get(*key)?;
            value.as_str().or_else(|| value.get("name").and_then(Value::as_str))
        })
        .unwrap_or("");
    let reason = ["terminationReason", "termination_reason", "reason", "status"]
        .iter()
        .find_map(|key| payload.get(*key).and_then(Value::as_str))
        .unwrap_or("")
        .to_ascii_lowercase();

    let (status, default_text) = match event.trim().to_ascii_lowercase().as_str() {
        "sessionstart" | "session_start" => ("idle", "已连接，待命中"),
        "sessionend" | "session_end" | "interrupt" | "turn_aborted" | "turnaborted" => ("idle", ""),
        "preinvocation" | "userpromptsubmit" | "userpromptsubmitted" | "beforesubmitprompt"
        | "pre_user_prompt" | "beforeagent" | "turn/start" | "step/start" => ("thinking", "思考中…"),
        "posttooluse" | "aftertool" | "tool/result" => {
            if payload.get("error").is_some() || reason.contains("error") || reason.contains("fail") {
                ("error", "工具执行失败")
            } else {
                ("thinking", "整理结果中…")
            }
        }
        "pretooluse" | "postinvocation" | "beforeshellexecution" | "afterfileedit"
        | "subagentstart" | "tool/call" | "pre_mcp_tool_use" | "post_mcp_tool_use"
        | "beforetool" | "pre_write_code" | "post_write_code" | "pre_run_command"
        | "post_run_command" | "pre_read_code" | "post_read_code" => {
            if is_question_tool(tool) {
                ("waiting", "等你确认操作")
            } else {
                ("working", tool_label(tool))
            }
        }
        "posttoolusefailure" | "erroroccurred" | "stopfailure" => ("error", "工具执行失败"),
        "permissionrequest" | "permissiondenied" | "approval/asked" | "approval/request" => {
            if is_auto_approval(payload) {
                return None;
            }
            ("waiting", "等你确认操作")
        }
        "notification" => {
            let kind = payload.get("notification_type")
                .or_else(|| payload.get("notificationType"))
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_ascii_lowercase();
            if matches!(kind.as_str(), "permission_prompt" | "elicitation_dialog" | "approval" | "approval_prompt") {
                if is_auto_approval(payload) { return None; }
                ("waiting", "等你确认操作")
            } else if kind == "idle_prompt" {
                ("idle", "")
            } else {
                return None;
            }
        }
        "stop" | "agentstop" | "subagentstop" | "afteragent" | "taskcompleted"
        | "turn_complete" | "turn/end" | "post_cascade_response" => {
            if matches!(reason.as_str(), "aborted" | "canceled" | "cancelled" | "user_canceled") {
                ("idle", "")
            } else if reason == "blocked" {
                ("waiting", "等你确认操作")
            } else if reason.contains("error") || reason.contains("fail") {
                ("error", "任务执行失败")
            } else {
                ("done", "任务完成")
            }
        }
        _ => return None,
    };

    Some(AgentEvent {
        status: status.to_string(),
        text: text_hint.map(str::to_string).or_else(|| {
            (!default_text.is_empty()).then(|| default_text.to_string())
        }),
        session: Some(session.to_string()),
        source: Some(source.to_string()),
    })
}

fn tool_label(tool: &str) -> &'static str {
    let tool = tool.to_ascii_lowercase();
    if ["edit", "write", "patch", "replace", "notebook"].iter().any(|key| tool.contains(key)) {
        "写代码中…"
    } else if ["command", "bash", "shell", "exec", "terminal"].iter().any(|key| tool.contains(key)) {
        "运行命令中…"
    } else if ["browser", "web", "fetch"].iter().any(|key| tool.contains(key)) {
        "查阅资料中…"
    } else if ["read", "grep", "search", "find", "list", "glob", "view"].iter().any(|key| tool.contains(key)) {
        "阅读代码中…"
    } else if tool.is_empty() {
        "处理任务中…"
    } else {
        "调用工具中…"
    }
}

fn is_question_tool(tool: &str) -> bool {
    let tool = tool.to_ascii_lowercase();
    ["ask_user", "askuser", "user_question", "request_user_input", "exit_plan_mode"]
        .iter()
        .any(|key| tool.contains(key)) || tool == "ask_question"
}

fn is_auto_approval(payload: &Value) -> bool {
    let mode = ["permission_mode", "permissionMode", "approval_policy", "approvalPolicy"]
        .iter()
        .find_map(|key| payload.get(*key).and_then(Value::as_str))
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    matches!(mode.as_str(), "bypasspermissions" | "bypass_permissions" | "dontask" | "dont_ask" | "never" | "full-auto" | "full_auto" | "auto" | "on-failure")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn qoder_events_map_to_lifecycle_states() {
        for (event, expected) in [
            ("UserPromptSubmit", "thinking"),
            ("PreToolUse", "working"),
            ("PostToolUseFailure", "error"),
            ("PermissionRequest", "waiting"),
            ("Stop", "done"),
        ] {
            let parsed = parse_event(&json!({"hook_event_name": event}), Some("Qoder"), None, None, None).unwrap();
            assert_eq!(parsed.status, expected);
            assert_eq!(parsed.session.as_deref(), Some("Qoder"));
            assert_eq!(parsed.source.as_deref(), Some("Qoder"));
        }
    }

    #[test]
    fn tool_labels_and_questions_match_host_semantics() {
        let write = parse_event(&json!({"hook_event_name":"PreToolUse","tool_name":"Write"}), Some("Qoder"), None, None, None).unwrap();
        assert_eq!(write.text.as_deref(), Some("写代码中…"));
        let question = parse_event(&json!({"hook_event_name":"PreToolUse","tool_name":"ask_user"}), Some("Qoder"), None, None, None).unwrap();
        assert_eq!(question.status, "waiting");
    }

    #[test]
    fn auto_approval_does_not_create_false_waiting() {
        assert!(parse_event(&json!({"hook_event_name":"PermissionRequest","permission_mode":"bypassPermissions"}), Some("Claude"), None, None, None).is_none());
    }

    #[test]
    fn cancelled_stop_returns_to_idle() {
        let parsed = parse_event(&json!({"hook_event_name":"stop","status":"aborted"}), Some("Cursor"), None, None, None).unwrap();
        assert_eq!(parsed.status, "idle");
    }
}
