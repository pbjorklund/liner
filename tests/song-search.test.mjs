import test from "node:test";
import assert from "node:assert/strict";
import { searchSong, songQuery } from "../src/songSearch.ts";
import { autoMatch } from "../src/timing.ts";
const track = {
  title: "Eye (feat. Stacy Epps)",
  artist: "Madvillain, Madlib, MF Doom, Stacy Epps",
};
const song = {
  id: 31380,
  artist: "Madvillain",
  title: "Eye",
  url: "https://genius.com/Madvillain-eye-lyrics",
};
const remix = { ...song, id: 1812910, title: "Eye (Koushik Remix)" };
const current = () => true;
test("Eye uses primary artist and title before searching Genius", async () => {
  const calls = [];
  const result = await searchSong(
    track,
    null,
    async (q) => {
      calls.push(q);
      return q === "Madvillain Eye" ? [remix, song] : [];
    },
    current,
  );
  assert.deepEqual(calls, ["Madvillain Eye"]);
  assert.equal(result.match.url, song.url);
  assert.equal(
    songQuery({ ...track, title: "Eye (Instrumental)" }),
    "Madvillain Eye (Instrumental)",
  );
});
test("fallback keeps a saved choice, deduplicates hits and rejects ambiguity", async () => {
  const result = await searchSong(
    track,
    String(remix.id),
    async (q) => (q.startsWith("Madvillain,") ? [song, remix] : [song]),
    current,
  );
  assert.equal(result.match, remix);
  assert.deepEqual(result.found, [song, remix]);
  assert.equal(
    (await searchSong(track, "999", async () => [song], current)).match,
    undefined,
  );
  assert.equal(
    (
      await searchSong(
        track,
        null,
        async () => [song, { ...song, id: 999 }],
        current,
      )
    ).match,
    undefined,
  );
});
test("Guinnessez finds the original when credited searches only return a translation", async () => {
  const recording = { artist: "MF Doom, Stahhr, 4ize", title: "Guinnessez" };
  const original = {
    id: 1441,
    title: "Guinnessez",
    artist: "MF DOOM",
    url: "https://genius.com/Mf-doom-guinnessez-lyrics",
  };
  const translation = {
    id: 11107105,
    title: "MF DOOM - Guinnessez ft. StaHHr, 4ize (Русский перевод)",
    artist: "Genius Russian Translations (Русский перевод)",
  };
  const other = { ...original, id: 999, artist: "Another artist" };
  const lookup = async (q) =>
    q === recording.title ? [other, original, translation] : [translation];
  const result = await searchSong(recording, null, lookup, current);
  assert.equal(result.match, original);
  assert.deepEqual(result.found, [original, translation]);
  assert.equal(
    (await searchSong(recording, "11107105", lookup, current)).match,
    translation,
  );
  assert.equal(
    (
      await searchSong(
        recording,
        null,
        async () => [translation, other],
        current,
      )
    ).match,
    undefined,
  );
});
const original = { id: 21, artist: "North Loop", title: "Westbound" };
const studio = { ...original, title: "Westbound (Studio)" };
const live = { ...original, id: 22, title: "Westbound (Live in Studio)" };

test("studio labels are optional on either side, with or without guest credits", async () => {
  for (const suffix of [
    " (Studio)",
    " [STUDIO]",
    " - Studio",
    " \u2013 Studio Version",
    " ( Studio Version ) ",
    " (feat. River) (Studio)",
    " [Studio] (ft. River)",
  ]) {
    const titled = { ...studio, title: original.title + suffix };
    assert.equal(autoMatch(original, [titled]), titled);
    const calls = [];
    const result = await searchSong(
      titled,
      null,
      async (query) => {
        calls.push(query);
        return query === "North Loop Westbound" ? [live, original] : [];
      },
      current,
    );
    assert.deepEqual(calls, ["North Loop Westbound"]);
    assert.equal(result.match, original);
  }
});

test("a studio fallback requires an unambiguous title and artist and never beats an exact or saved choice", async () => {
  const exact = { ...studio, id: 23 };
  const other = { ...original, id: 24, artist: "South Loop" };
  assert.equal(autoMatch(studio, [original, exact]), exact);
  assert.equal(
    autoMatch(studio, [original, exact, { ...exact, id: 25 }]),
    undefined,
  );
  assert.equal(
    autoMatch(studio, [original, { ...original, id: 26 }]),
    undefined,
  );
  assert.equal(autoMatch(studio, [other, live]), undefined);
  const calls = [];
  const result = await searchSong(
    studio,
    null,
    async (q) => {
      calls.push(q);
      return q === "Westbound" ? [other, original] : [live];
    },
    current,
  );
  assert.equal(result.match, original);
  assert.deepEqual(calls, [
    "North Loop Westbound",
    "North Loop Westbound (Studio)",
    "Westbound",
  ]);
  const saved = await searchSong(
    studio,
    "22",
    async (q) => (q.endsWith("(Studio)") ? [live] : [original]),
    current,
  );
  assert.equal(saved.match, live);
  assert.equal(
    (await searchSong(studio, "99", async () => [original], current)).match,
    undefined,
  );
});

test("meaningful version labels and words in the title survive automatic search", () => {
  for (const title of [
    "Studio",
    "(Studio)",
    "Westbound Studio",
    "Westbound (Studio) Part II",
    "Westbound (Studio Session)",
    "Westbound (Studio Remix)",
    live.title,
    "Westbound (Demo)",
    "Westbound (Instrumental)",
    "Westbound (Rehearsal)",
    "Westbound (Part II)",
    "Westbound (Studio]",
  ]) {
    assert.equal(songQuery({ ...original, title }), "North Loop " + title);
    assert.equal(autoMatch({ ...original, title }, [original]), undefined);
  }
  assert.equal(
    autoMatch({ ...original, title: "Westbound (Live) (Studio)" }, [original]),
    undefined,
  );
});

test("switching tracks stops fallback searches", async () => {
  let calls = 0;
  await searchSong(
    track,
    null,
    async () => {
      calls++;
      return [];
    },
    () => calls === 0,
  );
  assert.equal(calls, 1);
});
