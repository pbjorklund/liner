export const normalize = (text: string) =>
  text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\p{M}|['’]/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
// Only complete, delimited labels describe a release rather than the recording.
const edition =
  /^(?:(?:19|20)\d{2} )?(?:(?:digitally )?re-?master(?:ed)?(?: version| edition)?(?: (?:19|20)\d{2})?|reissue|(?:deluxe|expanded|special|anniversary|\d+(?:st|nd|rd|th) anniversary) edition)$/i;
const packaging =
  /^(?:studio(?: version)?|official (?:music )?(?:audio|video|lyric video))$/i;
const suffix = /(?:\(([^()[\]]+)\)|\[([^()[\]]+)\]|\s[-–—]\s+([^-–—()[\]]+))$/u;
const credit = /^(?:feat(?:uring)?|ft)\.?\s+(.+)$/i;
const inline = /\s+((?:feat(?:uring)?|ft)\.?\s+[^()[\]]+)$/i;
const version =
  /\b(?:live|remix|mix|edit|version|demo|instrumental|acoustic|session|rehearsal|dub|karaoke|cover|translation|reprise|remaster(?:ed)?|sped up|slowed)\b|\s[-–—]\s/i;

function ending(text: string) {
  const match = suffix.exec(text);
  if (!match) return;
  const label = (match[1] ?? match[2] ?? match[3]).trim().replace(/\s+/gu, " ");
  const base = text.slice(0, match.index).trimEnd();
  if (normalize(base)) return { base, label };
}

export function albumTitle(album: string) {
  let value = album.trim();
  for (let i = 0; i < 4; i++) {
    const part = ending(value);
    if (!part || !edition.test(part.label)) break;
    value = part.base;
  }
  return value;
}

function credited(text: string, part = ending(text)) {
  const bare = inline.exec(text);
  const label = part?.label ?? bare?.[1];
  const guest = label && credit.exec(label)?.[1];
  if (!guest || version.test(guest) || !normalize(guest)) return;
  const base = part?.base ?? text.slice(0, bare!.index).trimEnd();
  if (normalize(base)) return { base, guest: normalize(guest) };
}

export function artistName(artist: string) {
  const name = artist.trim().replace(/\s[-–—]\s+Topic$/i, "");
  const artistCredit = credited(name);
  const full = artistCredit?.base ?? name;
  // SONE and other players flatten lists of artists. Don't split band names
  // on an ampersand, slash or an x, or use a guest as the lead artist.
  const primary = full.split(/,\s+|;\s*/u)[0].trim();
  return { full, primary, guest: artistCredit?.guest };
}

function unprefixed(value: string, artist: string) {
  for (const separator of value.matchAll(/\s[-–—]\s+/gu)) {
    const prefix = value.slice(0, separator.index);
    if (normalize(prefix) !== normalize(artist)) continue;
    const rest = value.slice(separator.index + separator[0].length);
    if (normalize(rest)) return rest;
  }
  return value;
}

export type Names = { title: string; artist: string };
export function catalog({ title, artist }: Names) {
  const { primary, full, guest } = artistName(artist);
  let value = unprefixed(title.trim(), primary);
  let featured = guest;
  for (let i = 0; i < 6; i++) {
    const part = ending(value);
    if (part && (edition.test(part.label) || packaging.test(part.label))) {
      value = part.base;
      continue;
    }
    const extra = credited(value, part);
    if (!extra || (featured && featured !== extra.guest)) break;
    value = extra.base;
    featured = extra.guest;
  }
  return { artist: primary, title: value, full, guest: featured };
}
