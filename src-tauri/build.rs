fn main() {
    // tauri-build only declares tauri.conf.json and capabilities as build-script inputs, so a
    // regenerated icon.ico keeps linking the previously compiled resource.lib — the old icon.
    println!("cargo:rerun-if-changed=icons");
    tauri_build::build()
}
