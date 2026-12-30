import { useEffect, useEffectEvent, useState } from "react";
import type { Changes } from "./barLyrics.ts";
import { measures, defaultGrid, type Grid } from "./barGrid.ts";
import type { Filter } from "./barRhymes.ts";

export type Settings = {
  grid: Grid;
  automatic?: boolean;
  audio?: true;
  detail: boolean;
  zoom: number;
  filter: Filter;
  language: "English" | "Manual";
  near: boolean;
  edits: Changes;
};
export const defaults: Settings = {
  grid: defaultGrid,
  automatic: true,
  detail: true,
  zoom: 1,
  filter: "both",
  language: "English",
  near: false,
  edits: {},
};
export type Playback = {
  read: (now: number) => number | undefined;
  playing: boolean;
  bpm?: number;
  duration: number;
  offset: number;
  seek?: (at: number) => Promise<boolean>;
};

const prefix = "liner.bars.v1:";
const clearEvent = "liner-clear-bars";
// Settings and the open reader share one choice, even before a song loads.
const layoutListeners = new Set<(on: boolean) => void>();
let sessionLayout: boolean | undefined;

export function useBarPreference() {
  const [wanted, want] = useState(preference);
  useEffect(() => {
    layoutListeners.add(want);
    return () => {
      layoutListeners.delete(want);
    };
  }, []);
  return [wanted, want, sessionLayout !== undefined] as const;
}

export function clearBars() {
  for (const key of Object.keys(localStorage))
    if (key.startsWith(prefix)) localStorage.removeItem(key);
  sessionLayout = undefined;
  for (const update of layoutListeners) update(false);
  window.dispatchEvent(new Event(clearEvent));
}
function preference() {
  if (sessionLayout !== undefined) return sessionLayout;
  try {
    return localStorage.getItem(prefix + "layout") === "bars";
  } catch {
    return false;
  }
}
export function chooseBars(on: boolean) {
  try {
    localStorage.setItem(prefix + "layout", on ? "bars" : "lyrics");
    sessionLayout = undefined;
  } catch {
    sessionLayout = on;
  }
  for (const update of layoutListeners) update(on);
}
async function fingerprint(text: string) {
  const data = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(data), (x) =>
    x.toString(16).padStart(2, "0"),
  ).join("");
}

type RecordData = Omit<Settings, "edits"> & {
  versions?: Record<string, Changes>;
};
type Stored = {
  settings?: Settings;
  key?: string;
  revision?: string;
  warning?: string;
};
function validChange(v: unknown) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const c = v as Changes[string];
  return (
    [c.family, c.pronunciation].every(
      (x) => x === undefined || typeof x === "string",
    ) &&
    [c.at, c.end].every((x) => x === undefined || Number.isSafeInteger(x)) &&
    [c.join, c.split, c.ending].every(
      (x) => x === undefined || typeof x === "boolean",
    )
  );
}
const unreadable = "Could not read the saved bar map. Set the beat again.";
function validLayout(value: RecordData, duration: number) {
  // A broken manual grid should not discard a valid set of word edits.
  if (value.automatic !== true) {
    try {
      measures(value.grid, duration, 0);
    } catch {
      return false;
    }
  }
  return (
    [1, 1.5, 2, 3].includes(value.zoom) &&
    ["English", "Manual"].includes(value.language) &&
    ["off", "both", "internal", "ends"].includes(value.filter) &&
    typeof value.detail === "boolean" &&
    typeof value.near === "boolean" &&
    (value.audio === undefined ||
      (value.audio === true && value.automatic === false)) &&
    (value.automatic === undefined || typeof value.automatic === "boolean")
  );
}
function restore(key: string, revision: string, duration: number): Stored {
  const raw = localStorage.getItem(key);
  if (!raw) return { key, revision };
  const { versions, ...saved } = JSON.parse(raw) as RecordData;
  const edits = versions?.[revision] ?? {};
  if (
    !edits ||
    typeof edits !== "object" ||
    Array.isArray(edits) ||
    !Object.values(edits).every(validChange)
  )
    throw Error();
  if (!validLayout(saved, duration))
    return {
      key,
      revision,
      settings: { ...defaults, edits },
      warning: unreadable,
    };
  return { key, revision, settings: { ...saved, edits } };
}
async function load(identity: string, source: string, duration: number) {
  const [id, revision] = await Promise.all([
    fingerprint(identity || source),
    fingerprint(source),
  ]);
  const key = prefix + id;
  try {
    return restore(key, revision, duration);
  } catch {
    return {
      key,
      revision,
      warning: unreadable,
    } as Stored;
  }
}
function priorVersions(key: string) {
  try {
    const record = JSON.parse(localStorage.getItem(key) ?? "{}") as RecordData;
    return { ...record.versions };
  } catch {
    return {} as Record<string, Changes>;
  }
}
function saveLocal(state: Stored, settings?: Settings): Stored {
  const { key, revision } = state;
  try {
    if (!key || !revision) throw Error();
    if (settings) {
      const { edits, ...layout } = settings;
      const versions = priorVersions(key);
      if (Object.keys(edits).length) versions[revision] = edits;
      else delete versions[revision];
      // A quota failure must leave the previous grid and its edits intact.
      localStorage.setItem(key, JSON.stringify({ ...layout, versions }));
    } else localStorage.removeItem(key);
    return { key, revision, settings };
  } catch {
    if (!settings)
      return {
        ...state,
        warning: "Could not remove the saved bar map. Try again.",
      };
    return {
      key,
      revision,
      settings,
      warning: "Storage unavailable. Changes apply to this session only.",
    };
  }
}

// The recording owns its beat map. Each text/timing revision has a separate
// edit set, so replacing a file cannot silently retarget a tap or rhyme.
export function useBarSettings(
  identity: string,
  source: string,
  duration: number,
  want: (on: boolean) => void,
  edit: (open: boolean) => void,
) {
  const [saved, setSaved] = useState<Stored>();
  const discard = useEffectEvent((key?: string) => {
    if (key && key !== saved?.key) return;
    // A draft from another window must not bring a cleared map back.
    edit(false);
    want(false);
    if (saved) setSaved({ key: saved.key, revision: saved.revision });
  });
  useEffect(() => {
    let live = true;
    function clear() {
      discard();
    }
    function remote(event: StorageEvent) {
      if (event.newValue !== null || event.storageArea !== localStorage) return;
      if (event.key === null || event.key === prefix + "layout") clear();
      else if (event.key.startsWith(prefix)) discard(event.key);
    }
    window.addEventListener("storage", remote);
    window.addEventListener(clearEvent, clear);
    load(identity, source, duration)
      .then((value) => {
        if (live) setSaved(value);
      })
      .catch(() => {
        if (live) setSaved({ warning: "Only available in this session." });
      });
    return () => {
      live = false;
      window.removeEventListener(clearEvent, clear);
      window.removeEventListener("storage", remote);
    };
  }, [identity, source, duration]);
  return {
    saved,
    save(settings?: Settings) {
      const next = saveLocal(saved ?? {}, settings);
      setSaved(next);
      return !next.warning;
    },
  };
}
