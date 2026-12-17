import { invoke } from "@tauri-apps/api/core";
import { IN_SHELL } from "./settings";

/** Mirrors updater::UpdateInfo (camelCase over the wire). */
export interface UpdateInfo {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  /** Newer release exists and its installer asset has finished uploading. */
  assetReady: boolean;
  releaseUrl: string;
  assetName: string | null;
  downloadUrl: string | null;
  assetSha256: string | null;
  assetSize: number | null;
  notesSummary: string;
  releaseNotes: string[];
}

export interface UpdateProgressEvent {
  stage: "available" | "downloading" | "verifying" | "installing" | "up_to_date" | "error";
  message: string;
  info: UpdateInfo | null;
}

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export class UpdateToast {
  private root = el<HTMLDivElement>("update-toast");
  private title = el<HTMLSpanElement>("utTitle");
  private notes = el<HTMLUListElement>("utNotes");
  private actions = el<HTMLDivElement>("utActions");
  private status = el<HTMLDivElement>("utStatus");
  private installBtn = el<HTMLButtonElement>("utInstall");
  private openBtn = el<HTMLButtonElement>("utOpen");
  private closeBtn = el<HTMLButtonElement>("utClose");
  private info: UpdateInfo | null = null;
  private busy = false;

  constructor() {
    this.closeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.hide();
    });
    this.installBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      void this.install();
    });
    this.openBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.openPage();
    });
  }

  private show() {
    this.root.classList.add("show");
    if (IN_SHELL) void invoke("set_update_toast_visible", { visible: true });
  }

  hide() {
    this.root.classList.remove("show");
    if (IN_SHELL) void invoke("set_update_toast_visible", { visible: false });
  }

  /** Called by the background event and by the panel's manual check. */
  available(info: UpdateInfo) {
    this.info = info;
    this.busy = false;
    this.title.textContent = `发现新版本 v${info.latestVersion}`;
    this.notes.replaceChildren();
    for (const line of info.releaseNotes.slice(0, 3)) {
      const li = document.createElement("li");
      li.textContent = line;
      this.notes.append(li);
    }
    this.notes.hidden = info.releaseNotes.length === 0;
    this.actions.hidden = false;
    this.status.textContent = "";
    this.installBtn.textContent = "立即更新";
    this.installBtn.disabled = false;
    this.show();
  }

  /** Route any Rust-pushed progress event (background checker or manual check). */
  handleEvent(ev: UpdateProgressEvent) {
    if (ev.stage === "available" && ev.info) {
      this.available(ev.info);
      return;
    }
    // Every non-"available" state must repaint the whole card: the same DOM is
    // reused across events, so leftover title/notes/buttons from a previous
    // "发现新版本" would otherwise linger (e.g. manual check while up to date).
    this.notes.replaceChildren();
    this.notes.hidden = true;
    if (ev.stage === "up_to_date") {
      this.title.textContent = "检查更新";
      this.status.textContent = ev.message;
      this.actions.hidden = true;
      this.busy = false;
      this.show();
      return;
    }
    if (ev.stage === "error") {
      this.title.textContent = "检查更新失败";
      this.status.textContent = ev.message;
      this.actions.hidden = true;
      this.busy = false;
      this.show();
      return;
    }
    // downloading / verifying / installing
    this.title.textContent = "正在更新";
    this.busy = true;
    this.status.textContent = ev.message;
    this.actions.hidden = false;
    this.installBtn.disabled = true;
    this.installBtn.textContent = ev.stage === "downloading" ? "下载中…" : "安装中…";
    this.show();
  }

  private async install() {
    if (this.busy) return;
    if (!this.info?.downloadUrl || this.info.assetReady === false) {
      this.status.textContent = "更新包尚未就绪，请稍后重试";
      return;
    }
    this.busy = true;
    this.installBtn.disabled = true;
    this.status.textContent = "正在下载更新…";
    this.installBtn.textContent = "下载中…";
    try {
      await invoke("install_update", { info: this.info });
      // On success Rust exits the process and relaunches via the installer.
    } catch (err) {
      this.busy = false;
      this.installBtn.disabled = false;
      this.installBtn.textContent = "重试更新";
      this.status.textContent = typeof err === "string" ? err : String(err);
    }
  }

  private openPage() {
    const url = this.info?.releaseUrl || "https://github.com/DeerCat/MoyuCat/releases/latest";
    if (IN_SHELL) void invoke("open_release_page", { url });
    else window.open(url, "_blank");
  }
}
