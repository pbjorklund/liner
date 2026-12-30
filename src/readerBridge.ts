import { invoke } from "@tauri-apps/api/core";
import type { Lookup } from "./lyricLookup.ts";
import type { Destination } from "./destinations.ts";
import type { RequestArt } from "./artwork.ts";
declare global {
  interface Window {
    LinerAndroid: {
      request: (id: number, action: string, value: string) => void;
      cancel?: () => void;
      listenerSettings: () => void;
      open: (url: string) => void;
    };
    linerReply: (id: number, result: unknown) => void;
  }
}
let serial = 0;
const replies = new Map<number, (value: unknown) => void>();
window.linerReply = (id, result) => {
  replies.get(id)?.(result);
  replies.delete(id);
};
// The car has its own WebView. A cancelled request may never leave its
// native queue, so settle the promises here instead of retaining old tracks.
export function cancelReaderRequests() {
  window.LinerAndroid.cancel?.();
  for (const reply of replies.values()) reply("Cancelled");
  replies.clear();
}
async function desktop<T>(action: string, value: string | number): Promise<T> {
  switch (action) {
    case "artwork":
      return invoke("artwork", JSON.parse(String(value)));
    case "search":
      return invoke("genius", { query: value });
    case "song":
      return invoke("genius", { overview: value });
    case "notes":
      return invoke("genius", { song: value });
    case "album":
      return invoke("genius", { album: value });
    case "tracks":
      return invoke("genius_album_tracks", { album: value });
    default:
      throw Error("Unsupported reader command");
  }
}
export function call<T>(action: string, value: string | number = "") {
  if (!window.LinerAndroid) return desktop<T>(action, value);
  return new Promise<T>((resolve, reject) => {
    const id = ++serial;
    replies.set(id, (r) =>
      typeof r === "string" ? reject(r) : resolve(r as T),
    );
    try {
      window.LinerAndroid.request(id, action, String(value));
    } catch (error) {
      replies.delete(id);
      reject(error);
    }
  });
}
export function open(url: string) {
  if (!window.LinerAndroid) return invoke<void>("open_genius", { url });
  window.LinerAndroid.open(url);
}

export const androidLyrics: Lookup = (payload) =>
  call("lyrics", JSON.stringify(payload));
export const loadArt: RequestArt = (action, value) =>
  call("artwork", JSON.stringify({ action, value }));
export const launchAlbum = (destination: Destination) =>
  window.LinerAndroid
    ? call("open_album", JSON.stringify(destination))
    : invoke("open_album", { destination });
