// A live window and a standalone reader can share the same IndexedDB stores.
// Invalidate outstanding work in both, without broadcasting any song or account data.
type Change = "songs" | "lyrics" | "account" | "accountReady";
type Listener = (change: Change, remote: boolean) => void;
const listeners = new Set<Listener>();
const channel =
  typeof window !== "undefined" && window.BroadcastChannel
    ? new BroadcastChannel("liner.cache")
    : undefined;
let context = 0;
let lyrics = 0;
export const contextEpoch = () => context;
export const lyricsEpoch = () => lyrics;

function receive(change: Change, remote: boolean) {
  if (change === "songs" || change === "account") context++;
  if (change === "songs" || change === "lyrics") lyrics++;
  for (const listener of listeners) listener(change, remote);
}
if (channel)
  channel.onmessage = ({ data }) => {
    if (
      data === "songs" ||
      data === "lyrics" ||
      data === "account" ||
      data === "accountReady"
    )
      receive(data, true);
  };

export function announce(change: Change) {
  receive(change, false);
  channel?.postMessage(change);
}
export function onCacheChange(listener: Listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
