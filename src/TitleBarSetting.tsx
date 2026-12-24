import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
export function TitleBarSetting() {
  const [mode, setMode] = useState("auto");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  async function apply(choice?: string) {
    setBusy(true);
    setError("");
    try {
      setMode(
        (await invoke<string>("title_bar", { mode: choice ?? null })) ?? "auto",
      );
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void apply();
  }, []);
  return (
    <section>
      <strong id="bar-label">Title bar</strong>
      <p id="bar-help">
        Automatic hides the system title bar on Omarchy and Hyprland. In
        borderless mode, use your window manager to move or close Liner.
      </p>
      <select
        aria-labelledby="bar-label"
        aria-describedby="bar-help"
        value={mode}
        disabled={busy}
        onChange={(event) => void apply(event.target.value)}
      >
        <option value="auto">Automatic</option>
        <option value="borderless">Borderless</option>
        <option value="system">System</option>
      </select>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
