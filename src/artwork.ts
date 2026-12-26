import { normalize } from "./timing.ts";

type Credit = { name: string; joinphrase?: string };
type Group = {
  id: string;
  title: string;
  "primary-type"?: string;
  "artist-credit": Credit[];
  releases?: { id: string; title: string }[];
};
export type Release = {
  id: string;
  title?: string;
  status?: string;
  "artist-credit"?: Credit[];
  relations?: {
    type: string;
    ended?: boolean;
    "target-type": string;
    url?: { resource: string };
  }[];
  date?: string;
  country?: string;
  disambiguation?: string;
  media?: { format?: string }[];
  "cover-art-archive"?: { count: number; front: boolean };
};
type Scan = {
  image: string;
  types: string[];
  front: boolean;
  approved: boolean;
  comment?: string;
};
type Listing = {
  "release-groups"?: Group[];
  "release-count"?: number;
  count?: number;
  releases?: Release[];
  images?: Scan[];
};
export type RequestArt = (
  action: string,
  value: string,
) => Promise<Listing | null>;
export type Edition = {
  id: string;
  label: string;
  vinyl: boolean;
  count: number;
};
export type Page = { src: string; label: string; fallback?: string };

export function largeCover(src: string) {
  if (!src.startsWith("https://resources.tidal.com/images/")) return src;
  return src.replace(/\/\d+x\d+\.jpg$/, "/1280x1280.jpg");
}
function edition(row: Release): Edition {
  const format = row.media?.[0]?.format;
  return {
    id: row.id,
    label: [
      format,
      row.country,
      row.date?.slice(0, 4),
      row.disambiguation,
      row.id.slice(0, 6),
    ]
      .filter(Boolean)
      .join(" · "),
    vinyl: /vinyl/i.test(format ?? ""),
    count: row["cover-art-archive"]?.count ?? 0,
  };
}
export function artworkError(error: unknown, scans = false) {
  const service = scans ? "Cover Art Archive" : "MusicBrainz";
  const message = String(error);
  const status = /HTTP (\d{3})\b/.exec(message)?.[1];
  const delay = /retry after: (\d{1,6})\b/i.exec(message)?.[1];
  const retry =
    delay && Number(delay) > 0
      ? "Try again in " + Number(delay) + " s."
      : "Try again later.";
  if (status === "429") return service + " rate limit reached. " + retry;
  if (status === "503")
    return service + " is busy or temporarily unavailable. " + retry;
  if (status) return service + " returned HTTP " + status + ". " + retry;
  if (/timeout|timed out/i.test(message))
    return service + " took too long to respond. Try again.";
  if (/secure|TLS/i.test(message))
    return "Could not make a secure connection to " + service + ".";
  if (/network|reach|offline|connect/i.test(message))
    return "Cannot reach " + service + ". Check your connection.";
  return "Could not read the response from " + service + ". Try again.";
}

export async function matchingGroups(
  request: RequestArt,
  artist: string,
  album: string,
  complete = false,
) {
  const title = normalize(album),
    name = normalize(artist.split(", ")[0]);
  if (!title || !name) return [];
  const hits = await request(
    "groups",
    `releasegroup:"${title}" AND artist:"${name}"`,
  );
  if (complete && hits?.count !== hits?.["release-groups"]?.length) return [];
  return (
    hits?.["release-groups"]?.filter(
      (g) =>
        normalize(g.title) === title &&
        g["artist-credit"]?.some(
          (a) =>
            normalize(a.name) === name ||
            normalize(a.name) === normalize(artist),
        ),
    ) ?? []
  );
}
export async function releases(
  request: RequestArt,
  artist: string,
  album: string,
  partial?: (err: unknown) => void,
) {
  const groups = await matchingGroups(request, artist, album);
  const title = normalize(album);
  const group = groups.find((g) => g["primary-type"] === "Album") ?? groups[0];
  if (!group) return [];
  let data: Listing | null;
  try {
    data = await request("editions", group.id);
  } catch (error) {
    // Search results also identify releases when the edition service is busy.
    const candidates = group.releases?.filter(
      (r) => normalize(r.title) === title,
    );
    if (!candidates?.length) throw error;
    partial?.(error);
    return candidates.map((row) =>
      edition({ id: row.id, disambiguation: "Edition" }),
    );
  }
  return (data?.releases ?? [])
    .map(edition)
    .filter((e) => e.count > 0)
    .sort(
      (a, b) =>
        Number(b.count > 1) - Number(a.count > 1) ||
        Number(b.vinyl) - Number(a.vinyl) ||
        b.count - a.count,
    );
}
export function scanPages(data: Listing | null): Page[] {
  return (data?.images ?? []).flatMap((scan) => {
    if (
      !scan.approved ||
      !/^https?:\/\/coverartarchive\.org\/release\/[\da-f-]{36}\/\d+\.(jpg|png|gif|webp)$/i.test(
        scan.image,
      )
    )
      return [];
    const label = scan.types.join(" / ") || (scan.front ? "Front" : "Artwork");
    return [
      {
        src: scan.image.replace(/^http:/, "https:"),
        label: scan.comment ? label + " · " + scan.comment : label,
      },
    ];
  });
}
