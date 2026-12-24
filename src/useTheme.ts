import { invoke } from "@tauri-apps/api/core";
import { useEffect } from "react";

// Liner follows the live Omarchy theme so it belongs on the desktop it runs on.
export function useTheme() {
  useEffect(() => {
    let stopped = false;
    let timer: number;
    async function tick() {
      try {
        const theme = await invoke<Record<string, string>>("theme");
        for (const [name, value] of Object.entries(theme)) {
          document.documentElement.style.setProperty("--" + name, value);
        }
      } catch {}
      if (!stopped) timer = window.setTimeout(tick, 10000);
    }
    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, []);
}
