//! Shared MCP protocol plus the stdio transport. The HTTP transport lives in `mcp_http`; both call
//! `handle()` and forward `set_agent_status` through the same loopback bridge as the CLI.

use crate::agent::{send_cli, AgentEvent};
use serde_json::{json, Value};
use std::io::{self, BufRead, Write};

const SERVER_NAME: &str = "MoyuCat";
const TOOL_NAME: &str = "set_agent_status";
const STDIO_PROTOCOL_VERSION: &str = "2024-11-05";
const HTTP_PROTOCOL_VERSION: &str = "2025-03-26";
const SUPPORTED_PROTOCOL_VERSIONS: [&str; 4] =
    [STDIO_PROTOCOL_VERSION, HTTP_PROTOCOL_VERSION, "2025-06-18", "2025-11-25"];

fn protocol_version(request: &Value, http: bool) -> &'static str {
    let requested = request
        .get("params")
        .and_then(|params| params.get("protocolVersion"))
        .and_then(Value::as_str)
        .unwrap_or(if http { HTTP_PROTOCOL_VERSION } else { STDIO_PROTOCOL_VERSION });
    if SUPPORTED_PROTOCOL_VERSIONS.contains(&requested)
        && (!http || requested != STDIO_PROTOCOL_VERSION)
    {
        SUPPORTED_PROTOCOL_VERSIONS
            .iter()
            .copied()
            .find(|version| *version == requested)
            .unwrap()
    } else if http {
        HTTP_PROTOCOL_VERSION
    } else {
        STDIO_PROTOCOL_VERSION
    }
}

fn settings_file() -> Option<std::path::PathBuf> {
    std::env::var_os("APPDATA")
        .map(|root| std::path::PathBuf::from(root).join("com.local.moyucat").join("settings.json"))
}

fn mcp_enabled() -> bool {
    settings_file()
        .and_then(|path| std::fs::read_to_string(path).ok())
        .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
        .and_then(|value| value.get("mcpEnabled").and_then(Value::as_bool))
        .unwrap_or(true)
}

fn text_result(text: &str, is_error: bool) -> Value {
    json!({
        "content": [{ "type": "text", "text": text }],
        "isError": is_error
    })
}

pub(crate) fn handle(request: &Value, http: bool) -> Option<Value> {
    let id = request.get("id").cloned();
    let method = request.get("method").and_then(Value::as_str).unwrap_or("");
    let result = match method {
        "initialize" => json!({
            "protocolVersion": protocol_version(request, http),
            "capabilities": { "tools": {} },
            "serverInfo": { "name": SERVER_NAME, "version": env!("CARGO_PKG_VERSION") }
        }),
        "ping" => json!({}),
        "tools/list" => json!({
            "tools": [{
                "name": TOOL_NAME,
                "description": "Update the MoyuCat desktop pet's AI task status, bubble text, visible AI client source and session. Call working when executing tools or writing code, thinking while planning, waiting when approval is needed, done on success, error on failure, and idle when finished.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "status": { "type": "string", "enum": ["working", "thinking", "waiting", "done", "error", "idle"] },
                        "text": { "type": "string", "description": "Optional short status caption." },
                        "session": { "type": "string", "description": "Optional stable session identifier." },
                        "source": { "type": "string", "description": "Optional AI client name shown on the bubble, for example WorkBuddy, Claude Code or Cursor." }
                    },
                    "required": ["status"]
                }
            }]
        }),
        "tools/call" => {
            let arguments = request.get("params").and_then(|p| p.get("arguments")).cloned().unwrap_or_else(|| json!({}));
            let status = arguments.get("status").and_then(Value::as_str).unwrap_or("");
            if !mcp_enabled() {
                text_result("MoyuCat MCP is disabled. Enable AI 任务联动 & MCP in the MoyuCat settings panel.", true)
            } else if !matches!(status, "working" | "thinking" | "waiting" | "done" | "error" | "idle") {
                text_result("status must be one of: working, thinking, waiting, done, error, idle", true)
            } else {
                let event = AgentEvent {
                    status: status.to_string(),
                    text: arguments.get("text").and_then(Value::as_str).map(str::to_string),
                    session: arguments.get("session").and_then(Value::as_str).map(str::to_string),
                    source: arguments.get("source").and_then(Value::as_str).map(str::to_string),
                };
                let sent = serde_json::to_string(&event).map(|json| send_cli(&json)).unwrap_or(false);
                text_result(if sent { "MoyuCat status updated." } else { "MoyuCat is not running; start the desktop pet first." }, !sent)
            }
        }
        _ if id.is_some() => {
            return Some(json!({
                "jsonrpc": "2.0", "id": id,
                "error": { "code": -32601, "message": "Method not found" }
            }));
        }
        _ => return None,
    };
    id.map(|id| json!({ "jsonrpc": "2.0", "id": id, "result": result }))
}

/// Newline-delimited JSON-RPC over stdio. Notifications intentionally receive no response.
pub fn run_stdio() {
    let stdin = io::stdin();
    let mut stdout = io::stdout().lock();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let response = match serde_json::from_str::<Value>(trimmed) {
            Ok(request) => handle(&request, false),
            Err(error) => Some(json!({
                "jsonrpc": "2.0", "id": Value::Null,
                "error": { "code": -32700, "message": format!("Parse error: {error}") }
            })),
        };
        if let Some(response) = response {
            let _ = serde_json::to_writer(&mut stdout, &response);
            let _ = writeln!(stdout);
            let _ = stdout.flush();
        }
    }
}

#[tauri::command]
pub fn get_mcp_config() -> String {
    let executable = std::env::current_exe()
        .map(|path| path.to_string_lossy().to_string())
        .unwrap_or_else(|_| "MoyuCat.exe".to_string());
    serde_json::to_string_pretty(&json!({
        "mcpServers": {
            "MoyuCat": { "command": executable, "args": ["--mcp"] }
        }
    }))
    .unwrap_or_default()
}

#[tauri::command]
pub fn get_http_mcp_config() -> String {
    serde_json::to_string_pretty(&json!({
        "mcpServers": {
            "MoyuCat": { "type": "http", "url": crate::mcp_http::MCP_HTTP_URL }
        }
    }))
    .unwrap_or_default()
}

#[tauri::command]
pub fn get_agent_prompt() -> String {
    r#"请在任务执行期间主动调用 MoyuCat MCP 的 `set_agent_status` 工具，让桌面猫咪实时显示真实状态。

【调用规则】
- 开始理解需求或制定方案时：`status="thinking"`。
- 实际读取文件、搜索、写代码或执行工具时：`status="working"`。
- 需要我确认、补充信息或授权时：立即改为 `status="waiting"`，停止同步工作进度。
- 任务成功并完成验证时：`status="done"`，`text` 写一句简短结果总结。
- 实际失败且无法继续时：`status="error"`，`text` 写简短原因；可自动恢复的临时错误不要反复上报。
- 当前任务明确结束、取消，或不再需要展示完成气泡时：`status="idle"`。等待用户输入时不要调用 idle 来掩盖待确认状态。

【参数与文案】
- `source` 填写当前 AI 客户端名称，例如 WorkBuddy、Claude Code、Cursor、Codex，用于在气泡上显示来源；每次状态调用都带上。
- `session` 使用当前任务的稳定标识，同一任务保持不变；不要把客户端名称和会话标识混用。
- `text` 使用简短中文，描述真实阶段或结果，不暴露内部思考过程，不编造进度。
- 状态只在发生实际变化时发送，不要每个工具调用都重复推送。

【接入边界】
- 自动识别当前客户端。支持原生 hooks 时优先配置 `MoyuCat.exe --hook --source <客户端名>`，由客户端事件自动同步；MCP 仅作为补充，不能替代 hooks。不要为了同步状态擅自修改其他客户端配置、安装插件或创建临时脚本。
- 如果 MCP 不可用，继续完成主任务并简短说明无法同步，不要持续重试，也不要在回复中谎称已同步。
- 完成后先发送 done；仅当任务确实彻底结束、且不需要继续展示完成气泡时再发送 idle。

【客户端个性化接入】
- 如果我要求你配置当前客户端，先识别客户端名称与版本，只合并 `MoyuCat` 条目，保留其他服务器与自定义设置。
- Hooks 覆盖 Claude Code、Codex、Gemini CLI、Qwen Code、WorkBuddy、Qoder、Cursor、Windsurf、Antigravity、GitHub Copilot；使用下方【原生 Hooks 配置模板】中当前客户端对应的条目，按目标文件合并。OpenCode 与 DeepSeek Harness 需要原生插件，不能用命令 hooks 模板冒充；豆包工作版没有本地 hook 合约。
- WorkBuddy：合并到 ~/.workbuddy/mcp.json（或项目 .workbuddy/mcp.json），使用 mcpServers.MoyuCat = {"type":"http","url":"http://127.0.0.1:27422/mcp"}，保存后在连接器管理中信任。
- Claude Code：优先运行 claude mcp add --transport http --scope user MoyuCat http://127.0.0.1:27422/mcp。
- Cursor：合并到 ~/.cursor/mcp.json 或项目 .cursor/mcp.json，条目为 {"url":"http://127.0.0.1:27422/mcp"}。
- Codex：在 ~/.codex/config.toml 添加 [mcp_servers.MoyuCat] 与 url = "http://127.0.0.1:27422/mcp"，或运行 codex mcp add MoyuCat --url http://127.0.0.1:27422/mcp。
- Gemini CLI / Qwen Code：在各自 settings.json 的 mcpServers.MoyuCat 中使用 httpUrl = "http://127.0.0.1:27422/mcp"，或使用官方 mcp add --transport http 命令。
- OpenCode：优先运行 opencode mcp add MoyuCat --url http://127.0.0.1:27422/mcp；全局使用加 --global。
- Windsurf：使用当前版本「查看原始配置」打开的 mcp_config.json，按版本支持添加 HTTP url 或 stdio command/args。
- 其他客户端：优先使用官方 MCP 添加界面；只支持 stdio 时使用 MoyuCat 实际完整路径与 --mcp。字段或版本不确定时明确说明，不猜配置。
- 配置后先检查工具列表存在 set_agent_status，再调用一次 working 让我确认气泡；不要仅凭配置文件写入就宣称联动成功。"#.to_string()
}
