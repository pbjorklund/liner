import { useEffect, useMemo, useState } from "react";
import { collection, importFiles } from "./library.ts";
import { TitleBarSetting } from "./TitleBarSetting.tsx";
import { useFolder } from "./useFolder.ts";

export type Library = Awaited<ReturnType<typeof collection>>;
export function useLrcLibrary(recording?: string) {
  const [library, setLibrary] = useState<Library>([]),
    [libraryError, setLibraryError] = useState(""),
    [busy, setBusy] = useState(true);
  async function load(files?: File[]) {
    setBusy(true);
    setLibraryError("");
    try {
      setLibrary(
        await (files
          ? files.length
            ? importFiles(files)
            : collection([])
          : collection()),
      );
    } catch (err) {
      setLibraryError(String(err));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  const folder = useFolder(recording ?? "");
  const available = useMemo(() => {
    const names = new Set(folder.files.map((item) => item.name));
    return [...folder.files, ...library.filter((old) => !names.has(old.name))];
  }, [folder.files, library]);
  return {
    library,
    available,
    folder,
    load,
    busy,
    libraryError,
    ready: !busy && folder.ready,
  };
}

export function LibrarySettings({
  library,
  folder,
  load,
  busy,
  libraryError,
}: ReturnType<typeof useLrcLibrary>) {
  return (
    <>
      <LinuxSettings folder={folder} />
      <section className="card">
        <strong>Synced library · {library.length} files</strong>
        <p>
          Import a folder once. Liner keeps a local copy of timed .lrc files and
          matches by artist and title tags, Artist - Title.lrc or TIDAL track
          ID. Importing again replaces the library.
        </p>
        <nav>
          <label>
            {busy
              ? "Reading…"
              : library.length
                ? "Replace folder"
                : "Import folder"}
            <input
              type="file"
              multiple
              disabled={busy}
              ref={(el) => {
                el?.setAttribute("webkitdirectory", "");
              }}
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                if (files.length) void load(files);
                e.target.value = "";
              }}
            />
          </label>
          {library.length > 0 && (
            <button type="button" disabled={busy} onClick={() => void load([])}>
              Forget library
            </button>
          )}
        </nav>
        {libraryError && <p role="alert">{libraryError}</p>}
      </section>
    </>
  );
}

function LinuxSettings({ folder }: { folder: ReturnType<typeof useFolder> }) {
  if (window.linerWindows) return null;
  return (
    <>
      <TitleBarSetting />
      <section className="card">
        <strong>Live folder · {folder.files.length} timed files</strong>
        <p style={{ overflowWrap: "anywhere" }}>
          {folder.path ||
            "Connect a local or mounted LRC folder once. Liner checks for changes on each track and every 15 seconds."}
        </p>
        <nav>
          <button
            type="button"
            disabled={folder.busy}
            onClick={() => folder.select("choose")}
          >
            {folder.path ? "Change folder" : "Connect folder"}
          </button>
          {folder.path && (
            <>
              <button type="button" onClick={folder.refresh}>
                Refresh
              </button>
              <button
                type="button"
                disabled={folder.busy}
                onClick={() => folder.select("disconnect")}
              >
                Disconnect folder
              </button>
            </>
          )}
        </nav>
      </section>
    </>
  );
}
