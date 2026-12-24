import { normalize } from "./timing.ts";

type Group = {
  id: string;
  title: string;
  "primary-type"?: string;
  "artist-credit": { name: string }[];
  releases?: { id: string; title: string }[];
};
type Release = {
  id: string;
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
export async function releases(
  request: RequestArt,
  artist: string,
  album: string,
) {
  const title = normalize(album),
    name = normalize(artist.split(", ")[0]);
  if (!title || !name) return [];
  const hits = await request(
    "groups",
    `releasegroup:"${title}" AND artist:"${name}"`,
  );
  const groups =
    hits?.["release-groups"]?.filter(
      (g) =>
        normalize(g.title) === title &&
        g["artist-credit"]?.some(
          (a) =>
            normalize(a.name) === name ||
            normalize(a.name) === normalize(artist),
        ),
    ) ?? [];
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
