import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { entry } from "./library.ts";

type FileEntry = NonNullable<ReturnType<typeof entry>>;
type Scan = Record<string, [string, string | null]>;
export function useFolder(track: string) {
  const [path, setPath] = useState<string | null>(null),
    [files, setFiles] = useState<FileEntry[]>([]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(!window.linerWindows),
    [scanned, setScanned] = useState<string>(),
    [revision, refresh] = useState(0);
  const scanKey = JSON.stringify([track, path, revision]);
  const cache = useRef(
    new Map<string, { version: string; item?: FileEntry }>(),
  );
  async function select(action: string) {
    setBusy(true);
    try {
      const next = await invoke<string | null>("library_folder", { action });
      if (next !== path) {
        cache.current.clear();
        setFiles([]);
        setPath(next);
      }
      setError("");
      refresh((n) => n + 1);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (!window.linerWindows) void select("get");
  }, []);
  useEffect(() => {
    if (!path) return;
    let stopped = false;
    let timer: number;
    function updateFiles(rows: Scan) {
      const next = new Map<string, { version: string; item?: FileEntry }>();
      let changed = false;
      for (const [name, [version, text]] of Object.entries(rows)) {
        const item =
          text === null ? cache.current.get(name)?.item : entry(name, text);
        if (text !== null) changed = true;
        next.set(name, { version, item });
      }
      if (changed || next.size !== cache.current.size)
        setFiles(
          Array.from(next.values()).flatMap((row) =>
            row.item ? [row.item] : [],
          ),
        );
      cache.current = next;
    }
    async function scan() {
      try {
        const known = Object.fromEntries(
          Array.from(cache.current, ([name, row]) => [name, row.version]),
        );
        const rows = await invoke<Scan>("scan_folder", { known });
        if (stopped) return;
        updateFiles(rows);
        setError("");
      } catch (e) {
        if (!stopped) {
          cache.current.clear();
          setFiles([]);
          setError(String(e));
        }
      }
      if (!stopped) {
        setScanned(scanKey);
        timer = window.setTimeout(scan, 15000);
      }
    }
    timer = window.setTimeout(scan, 250);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [scanKey, path]);
  return {
    ready: !busy && (!path || scanned === scanKey),
    path,
    files,
    error,
    busy,
    select,
    refresh: () => refresh((n) => n + 1),
  };
}
