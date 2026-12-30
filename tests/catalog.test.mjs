import assert from "node:assert/strict";
import test from "node:test";
import { autoMatch } from "../src/timing.ts";
import { searchSong, songQuery } from "../src/songSearch.ts";
import { entry, resolve } from "../src/library.ts";

const song = { id: 21, artist: "North Loop", title: "Westbound" };
const track = { ...song, id: "local", album: "Stations", duration: 211000 };
const plain = "North Loop Westbound";
test("known catalog labels and credits are optional, not part of playback identity", async () => {
  for (const [title, artist = track.artist] of [
    ["Westbound (2014 Remaster)"],
    ["Westbound (Studio) [Deluxe Edition]"],
    ["Westbound (feat. River) - Remastered 2011"],
    ["Westbound feat. River"],
    ["Westbound (2012 Reissue) [20th Anniversary Edition]"],
    ["Westbound [ft. River] — 2025 Remastered Version"],
    ["Westbound (Digitally Remastered)"],
    ["North Loop - Westbound (Official Audio)", "North Loop - Topic"],
    ["Westbound", "North Loop feat. River"],
    ["Westbound [Official Music Video]", "North Loop; River"],
    ["Westbound (Remastered)", "North Loop (featuring River)"],
  ]) {
    const metadata = Object.freeze({ ...track, artist, title });
    assert.equal(songQuery(metadata), plain, title);
    assert.equal(autoMatch(metadata, [song]), song, title);
    const calls = [];
    const found = await searchSong(
      metadata,
      null,
      async (q) => {
        calls.push(q);
        return [song];
      },
      () => true,
    );
    assert.deepEqual(calls, [plain]);
    assert.equal(found.match, song);
    assert.equal(metadata.title, title);
  }
});
test("a complete band name, explicit guest and exact recording win; unresolved ties stay open", async () => {
  const duo = { ...track, artist: "North Loop, River" };
  const exact = { ...song, id: 27, artist: duo.artist };
  assert.equal(autoMatch(duo, [song, exact]), exact);
  for (const name of [
    "North Loop & River",
    "North Loop x River",
    "North Loop/River",
  ]) {
    assert.equal(autoMatch({ ...track, artist: name }, [song]), undefined);
  }
  const guest = { ...song, id: 23, title: "Westbound (feat. River)" };
  const other = { ...song, id: 24, title: "Westbound (feat. Lake)" };
  const named = { ...track, title: "Westbound ft. River (Remastered)" };
  assert.equal(autoMatch(named, [song, other, guest]), guest);
  assert.equal(autoMatch(named, [other]), undefined);
  assert.equal(
    autoMatch({ ...track, artist: "North Loop featuring Lake" }, [guest]),
    undefined,
  );
  assert.equal(autoMatch(track, [guest, other]), undefined);
  const edition = { ...song, id: 28, title: "Westbound (2024 Remaster)" };
  assert.equal(autoMatch(edition, [song, edition]), edition);
  assert.equal(
    autoMatch(edition, [song, edition, { ...edition, id: 29 }]),
    undefined,
  );
  assert.equal(
    (
      await searchSong(
        edition,
        "21",
        async () => [song, edition],
        () => true,
      )
    ).match,
    song,
  );
  assert.equal(
    (
      await searchSong(
        edition,
        "44",
        async () => [song, edition],
        () => true,
      )
    ).match,
    undefined,
  );
});
test("qualifiers, broken labels, literal title words and wrong artists aren't dropped", () => {
  for (const title of [
    "Other - Westbound (Official Audio)",
    "Westbound (ft. River Remix)",
    "Westbound (feat. River]",
    "Westbound (Live) [Remaster]",
    "Westbound ft. River - Unplugged",
    "Westbound (Remastered Live)",
    "Westbound Remastered",
    "Westbound (Radio Edit)",
    "Westbound (Acoustic)",
    "Westbound (Clean)",
    "Westbound (Stereo Mix)",
    "Westbound (Instrumental)",
    "Westbound (Alternate Take)",
    "Westbound [Demo]",
    "Westbound - Part 2",
    "Westbound (Remastered) Pt. 2",
  ]) {
    const named = { ...song, title };
    assert.notEqual(songQuery(named), plain, title);
    assert.equal(autoMatch(named, [song]), undefined, title);
    assert.equal(autoMatch(track, [named]), undefined, title);
  }
  assert.equal(autoMatch({ ...track, artist: "" }, [song]), undefined);
  assert.equal(autoMatch(track, [{ ...song, artist: "River" }]), undefined);
});
test("local folders, tags and filenames use the same credits and version rules", () => {
  const text = "[00:02]Platform";
  const named = {
    ...track,
    artist: "North Loop ft. River",
    title: "Westbound (2014 Remaster)",
  };
  const plainFile = entry("North Loop/04 Westbound.lrc", text);
  const edition = entry("North Loop - Westbound (2014 Remaster).lrc", text);
  const tagged = entry(
    "01.lrc",
    "[ar:North Loop]\n[ti:Westbound (Remastered)]\n" + text,
  );
  assert.equal(resolve(named, [plainFile]), plainFile);
  assert.equal(resolve(track, [tagged]), tagged);
  const bracketed = entry(
    "other.lrc",
    "[ar:North Loop]\n[ti:Westbound [2011 Remaster]]\n" + text,
  );
  assert.equal(resolve(track, [bracketed]), bracketed);
  assert.equal(resolve(track, [edition]), edition);
  assert.equal(resolve(named, [plainFile, edition]), edition);
  assert.equal(resolve(named, [edition, { ...edition }, plainFile]), undefined);
  for (const file of [
    entry("North Loop - Westbound (Live).lrc", text),
    entry("North Loop - Westbound (feat. River].lrc", text),
    entry("North Loop - Westbound feat. River - Disco.lrc", text),
    entry(
      "North Loop - Westbound.lrc",
      "[ar:North Loop]\n[ti:Westbound [Live]]\n" + text,
    ),
    entry("North Loop - Westbound.lrc", "[ar:Other]\n" + text),
    entry("North Loop - Westbound.lrc", "[length:02:18]\n" + text),
  ])
    assert.equal(resolve(named, [file]), undefined);
});
