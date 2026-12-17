#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let args: Vec<String> = std::env::args().collect();
    // Host hooks own stdin/stdout, so this mode must return before the GUI.
    if args.iter().any(|arg| arg == "--hook") {
        MoyuCatLib::run_hook_cli(&args);
        return;
    }
    // MCP clients own stdout, so this mode must return before the GUI or any diagnostic output.
    if args.iter().any(|arg| arg == "--mcp") {
        MoyuCatLib::run_mcp_stdio();
        return;
    }
    // AI clients call `MoyuCat --agent-event '{"status":"working"}'`. A running pet owns the
    // loopback bridge, so this process only forwards the line and exits instead of booting a
    // second app. When nothing is listening, fall through to the normal launch.
    for (i, arg) in args.iter().enumerate() {
        let payload = if let Some(rest) = arg.strip_prefix("--agent-event=") {
            Some(rest.to_string())
        } else if arg == "--agent-event" {
            args.get(i + 1).cloned()
        } else {
            None
        };
        if let Some(json) = payload {
            if MoyuCatLib::send_agent_cli(&json) {
                return;
            }
            break;
        }
    }
    MoyuCatLib::run()
}
