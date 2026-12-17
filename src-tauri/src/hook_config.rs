//! Client hook templates. Event names and nesting follow each host's public hook format;
//! only the executable path and MoyuCat source name are product-specific.

use serde_json::{json, Value};

pub fn all_configs(executable: &str) -> Value {
    json!({
        "Claude Code": wrapped("~/.claude/settings.json", command(executable, "Claude"), 3, true),
        "Codex": wrapped("~/.codex/hooks.json", command(executable, "Codex"), 3, true),
        "Gemini CLI": wrapped("~/.gemini/settings.json", command(executable, "Gemini"), 3000, true),
        "Qwen Code": wrapped("~/.qwen/settings.json", command(executable, "Qwen"), 3, true),
        "WorkBuddy": workbuddy(executable),
        "Qoder": wrapped("~/.qoder/settings.json", command(executable, "Qoder"), 3, true),
        "Cursor": {
            "target_file": "~/.cursor/hooks.json",
            "config": {
                "version": 1,
                "hooks": {
                    "postToolUse": [flat(command(executable, "Cursor"))],
                    "postToolUseFailure": [flat(command(executable, "Cursor"))],
                    "stop": [flat(command(executable, "Cursor"))]
                }
            }
        },
        "Windsurf": {
            "target_file": "~/.codeium/windsurf/hooks.json",
            "config": {
                "hooks": {
                    "post_cascade_response": [flat(command(executable, "Windsurf"))],
                    "pre_mcp_tool_use": [flat(command(executable, "Windsurf"))],
                    "pre_read_code": [flat(command(executable, "Windsurf"))],
                    "pre_run_command": [flat(command(executable, "Windsurf"))],
                    "pre_user_prompt": [flat(command(executable, "Windsurf"))],
                    "pre_write_code": [flat(command(executable, "Windsurf"))]
                }
            }
        },
        "Antigravity": {
            "target_file": "~/.gemini/config/hooks.json",
            "config": {
                "MoyuCat-companion": {
                    "SessionStart": [flat(command(executable, "Antigravity"))],
                    "PreInvocation": [flat(command(executable, "Antigravity"))],
                    "PostToolUse": [nested(command(executable, "Antigravity"), "*", 3)],
                    "Stop": [flat(command(executable, "Antigravity"))]
                }
            }
        },
        "GitHub Copilot": {
            "target_file": "~/.copilot/hooks/MoyuCat.json",
            "config": {
                "version": 1,
                "hooks": {
                    "UserPromptSubmit": [copilot(command(executable, "Copilot"))],
                    "PostToolUse": [copilot(command(executable, "Copilot"))],
                    "ErrorOccurred": [copilot(command(executable, "Copilot"))],
                    "Stop": [copilot(command(executable, "Copilot"))]
                }
            }
        },
        "_notes": {
            "OpenCode": "Requires the native MoyuCat plugin; a command-hook template is not equivalent.",
            "DeepSeek Harness": "Requires the native MoyuCat plugin; a command-hook template is not equivalent.",
            "Doubao Work": "No local hook contract; use MCP when the client supports it."
        }
    })
}

fn workbuddy(executable: &str) -> Value {
    let cmd = command(executable, "WorkBuddy");
    json!({
        "target_file": "~/.codebuddy/settings.json",
        "config": {
            "hooks": {
                "SessionStart": [nested(cmd.clone(), "startup", 3)],
                "SessionEnd": [nested(cmd.clone(), "other", 3)],
                "UserPromptSubmit": [flat(cmd.clone())],
                "PreToolUse": [nested(cmd.clone(), "*", 3)],
                "PostToolUse": [nested(cmd.clone(), "*", 3)],
                "Stop": [flat(cmd)]
            }
        },
        "notes": "Current WorkBuddy documentation lists these six lifecycle events. PermissionRequest and PostToolUseFailure are not included because they are not documented for WorkBuddy."
    })
}

fn wrapped(target: &str, cmd: String, timeout: u32, lifecycle: bool) -> Value {
    let mut hooks = serde_json::Map::new();
    for event in ["UserPromptSubmit", "PreToolUse", "PostToolUse", "PostToolUseFailure", "PermissionRequest", "Stop"] {
        hooks.insert(event.to_string(), json!([nested(cmd.clone(), "*", timeout)]));
    }
    if lifecycle {
        hooks.insert("SessionStart".to_string(), json!([flat(cmd.clone())]));
        hooks.insert("SessionEnd".to_string(), json!([flat(cmd.clone())]));
    }
    json!({"target_file": target, "config": {"hooks": hooks}})
}

fn nested(cmd: String, matcher: &str, timeout: u32) -> Value {
    json!({"matcher": matcher, "hooks": [{"type": "command", "command": cmd, "timeout": timeout}]})
}

fn flat(cmd: String) -> Value {
    json!({"type": "command", "command": cmd, "timeout": 3})
}

fn copilot(cmd: String) -> Value {
    json!({"type": "command", "command": cmd, "powershell": cmd, "timeout": 3})
}

fn command(executable: &str, source: &str) -> String {
    if cfg!(windows) {
        format!("\"{executable}\" --hook --source {source}")
    } else {
        format!("'{}' --hook --source {source}", executable.replace('\'', "'\\''"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn templates_cover_all_command_hook_clients() {
        let configs = all_configs("C:/MoyuCat.exe");
        for client in ["Claude Code", "Codex", "Gemini CLI", "Qwen Code", "WorkBuddy", "Qoder", "Cursor", "Windsurf", "Antigravity", "GitHub Copilot"] {
            assert!(configs.get(client).is_some(), "missing {client}");
        }
        assert_eq!(configs["Qoder"]["config"]["hooks"]["PreToolUse"][0]["hooks"][0]["timeout"], 3);
        assert_eq!(configs["Gemini CLI"]["config"]["hooks"]["PreToolUse"][0]["hooks"][0]["timeout"], 3000);
        let workbuddy = configs["WorkBuddy"]["config"]["hooks"].as_object().unwrap();
        assert_eq!(workbuddy.len(), 6);
        assert!(!workbuddy.contains_key("PermissionRequest"));
        assert!(!workbuddy.contains_key("PostToolUseFailure"));
        assert_eq!(configs["WorkBuddy"]["config"]["hooks"]["SessionStart"][0]["matcher"], "startup");
    }
}
