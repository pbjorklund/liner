import { useEffect, useRef, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import {
  albumLinks,
  services,
  type Destination,
  type Destinations,
} from "./destinations.ts";
import { artworkError, type RequestArt } from "./artwork.ts";
import { normalize } from "./timing.ts";

const desktop: RequestArt = (action, value) =>
  invoke("artwork", { action, value });
const openDesktop = (destination: Destination) =>
  invoke<void>("open_album", { destination });

type Props = {
  artist: string;
  album: string;
  request?: RequestArt;
  launch?: (destination: Destination) => Promise<unknown>;
};
export function AlbumLinks(props: Props) {
  const { artist, album } = props;
  if (
    !normalize(artist) ||
    !normalize(album) ||
    artist.length + album.length > 480
  )
    return null;
  return <Services key={JSON.stringify([artist, album])} {...props} />;
}
function Services({
  artist,
  album,
  request = desktop,
  launch = openDesktop,
}: Props) {
  const [results, setResults] = useState<Destinations>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [failed, setFailed] = useState("");
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => current.current?.abort(), []);
  async function find() {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    setBusy(true);
    setProblem("");
    setFailed("");
    try {
      const links = await albumLinks(request, artist, album, controller.signal);
      if (!controller.signal.aborted) setResults(links);
    } catch (error) {
      if (!controller.signal.aborted) {
        setResults({});
        setProblem(artworkError(error));
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  async function open(destination: Destination) {
    setFailed("");
    try {
      await launch(destination);
    } catch {
      setFailed(
        "Could not open " +
          destination.service +
          ". Check your browser settings.",
      );
    }
  }
  return (
    <section className="album-links" aria-label="Streaming services">
      <small>
        To find links, Liner sends the artist and album title to MusicBrainz.
        Searches send those names to the service you choose.
      </small>
      {(!results || problem) && (
        <button type="button" disabled={busy} onClick={find}>
          {busy
            ? "Looking up album…"
            : problem
              ? "Retry album lookup"
              : "Find album links"}
        </button>
      )}
      {problem && <small role="status">{problem}</small>}
      {results && !busy && (
        <nav aria-label="Open in another service">
          {services.map((service) => {
            const albumId = results[service];
            const destination = albumId
              ? { service, albumId }
              : { service, search: artist.trim() + " " + album.trim() };
            return (
              <button
                type="button"
                key={service}
                onClick={() => void open(destination)}
              >
                {albumId ? "Open on " : "Search "}
                {service}
                <ArrowUpRight aria-hidden="true" />
              </button>
            );
          })}
        </nav>
      )}
      {failed && <small role="alert">{failed}</small>}
    </section>
  );
}
