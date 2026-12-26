import { invoke } from "@tauri-apps/api/core";
import { useEffect } from "react";

// Liner follows the live Omarchy theme so it belongs on the desktop it runs on.
export function useTheme() {
  useEffect(() => {
    if (window.linerWindows) return;
    let stopped = false;
    let timer: number;
    async function tick() {
      try {
        const theme = await invoke<Record<string, string>>("theme");
        if (stopped) return;
        document.documentElement.dataset.theme =
          theme.mode === "light" ? "light" : "dark";
        for (const [name, value] of Object.entries(theme)) {
          document.documentElement.style.setProperty("--" + name, value);
        }
      } catch {
        // Keep the last palette if the desktop theme is temporarily unavailable.
      }
      if (!stopped) timer = window.setTimeout(tick, 10000);
    }
    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, []);
}
