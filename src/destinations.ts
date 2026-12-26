import { matchingGroups, type RequestArt, type Release } from "./artwork.ts";
import { normalize } from "./timing.ts";

export const services = ["TIDAL", "Spotify", "Qobuz"] as const;
export type Service = (typeof services)[number];
export type Destinations = Partial<Record<Service, string>>;
export type Destination =
  { service: Service; albumId: string } | { service: Service; search: string };

// Extract only the ID from an album path. Neither native bridge accepts URLs.
export function identify(url: string) {
  if (
    typeof url !== "string" ||
    url.length > 512 ||
    /[\s\u0000-\u001f]/.test(url)
  )
    return;
  const tidal =
    /^https:\/\/(?:(?:listen|www)\.)?tidal\.com\/(?:browse\/)?album\/([1-9]\d{0,18})\/?$/.exec(
      url,
    );
  if (tidal) return { service: "TIDAL", albumId: tidal[1] } as const;
  const spotify =
    /^https:\/\/open\.spotify\.com\/album\/([a-zA-Z0-9]{22})\/?$/.exec(url);
  if (spotify) return { service: "Spotify", albumId: spotify[1] } as const;
  const qobuz =
    /^https:\/\/(?:(?:open|play)\.qobuz\.com\/album|www\.qobuz\.com\/[a-z]{2}-[a-z]{2}\/album\/[a-zA-Z0-9_-]+)\/([a-zA-Z0-9]{12,14})\/?$/.exec(
      url,
    );
  if (qobuz) return { service: "Qobuz", albumId: qobuz[1] } as const;
}

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
function credit(artists?: { name: string; joinphrase?: string }[]) {
  return normalize(
    artists?.map((a) => a.name + (a.joinphrase ?? " ")).join("") ?? "",
  );
}
function matches(row: Release, name: string, title: string) {
  return (
    uuid.test(row.id) &&
    row.status === "Official" &&
    normalize(row.title ?? "") === title &&
    credit(row["artist-credit"]) === name
  );
}
function albumTarget(link: NonNullable<Release["relations"]>[number]) {
  if (
    link.ended ||
    link["target-type"] !== "url" ||
    !/^(?:streaming|free streaming|paid streaming|purchase for download|download for free)$/.test(
      link.type,
    )
  )
    return;
  return identify(link.url?.resource ?? "");
}
function candidates(rows: Release[], name: string, title: string) {
  const ids = {
    TIDAL: new Set<string>(),
    Spotify: new Set<string>(),
    Qobuz: new Set<string>(),
  };
  for (const row of rows) {
    if (!matches(row, name, title)) continue;
    for (const link of row.relations ?? []) {
      const target = albumTarget(link);
      if (target) ids[target.service].add(target.albumId);
    }
  }
  const result: Destinations = {};
  for (const service of services) {
    if (ids[service].size === 1) result[service] = [...ids[service]][0];
  }
  return result;
}

export async function albumLinks(
  request: RequestArt,
  artist: string,
  album: string,
  signal: AbortSignal,
): Promise<Destinations> {
  const name = normalize(artist),
    title = normalize(album);
  if (!name || !title || signal.aborted) return {};
  const groups = (await matchingGroups(request, artist, album, true)).filter(
    (g) =>
      credit(g["artist-credit"]) === name && g["primary-type"] !== "Single",
  );
  if (signal.aborted || groups.length !== 1 || !uuid.test(groups[0].id))
    return {};
  const data = await request("links", groups[0].id);
  if (!data?.releases || signal.aborted) return {};
  // Truncated pages and conflicting editions cannot establish a unique link.
  if (data["release-count"] !== data.releases.length) return {};
  return candidates(data.releases, name, title);
}
