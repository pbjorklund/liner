import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { readerServer } from "./reader-server.mjs";
import { albumLinks, identify } from "../src/destinations.ts";
import { artworkError } from "../src/artwork.ts";

const id = "10000000-0000-4000-8000-000000000001";
const artist = "North Loop",
  album = "Night Service";
const group = {
  id,
  title: album,
  "artist-credit": [{ name: artist }],
  "primary-type": "Album",
};
const relation = (resource) => ({
  type: "streaming",
  "target-type": "url",
  url: { resource },
});
const spotify = "0123456789abcdefghijKL";
const qobuz = "123456789abcd";
const release = {
  ...group,
  status: "Official",
  relations: [
    relation("https://tidal.com/browse/album/92"),
    relation("https://open.spotify.com/album/" + spotify),
    relation(
      "https://www.qobuz.com/se-en/album/night-service-north-loop/" + qobuz,
    ),
  ],
};

function lookup(releases, groups = [group], count = releases.length) {
  return albumLinks(
    async (action) =>
      action === "groups"
        ? { "release-groups": groups, count: groups.length }
        : { releases, "release-count": count },
    artist,
    album,
    new AbortController().signal,
  );
}
test("only complete artist and title matches with one album identifier per service link directly", async () => {
  const expected = { TIDAL: "92", Spotify: spotify, Qobuz: qobuz };
  assert.deepEqual(await lookup([release, release]), expected);
  for (const other of [
    { title: "Night Service Deluxe" },
    { "artist-credit": [{ name: "Other" }] },
    { status: "Bootleg" },
    { relations: release.relations.map((link) => ({ ...link, ended: true })) },
    {
      relations: release.relations.map((link) => ({ ...link, type: "lyrics" })),
    },
  ]) {
    assert.deepEqual(await lookup([{ ...release, ...other }]), {});
  }
  assert.deepEqual(
    await lookup([release], [group, { ...group, id: id.replace(/1$/, "2") }]),
    {},
  );
  assert.deepEqual(await lookup([release], [group], 2), {});
  for (const [groups, releases] of [
    [undefined, 1],
    [1, undefined],
    [2, 1],
  ]) {
    const response = async (action) =>
      action === "groups"
        ? { "release-groups": [group], count: groups }
        : { releases: [release], "release-count": releases };
    assert.deepEqual(
      await albumLinks(response, artist, album, new AbortController().signal),
      {},
    );
  }
  assert.deepEqual(
    await lookup([
      release,
      {
        ...release,
        relations: [relation("https://listen.tidal.com/album/93")],
      },
    ]),
    { Spotify: spotify, Qobuz: qobuz },
  );
  const controller = new AbortController();
  const calls = [];
  const request = async (action) => {
    calls.push(action);
    controller.abort();
    return { "release-groups": [group] };
  };
  assert.deepEqual(
    await albumLinks(request, artist, "", controller.signal),
    {},
  );
  assert.deepEqual(
    await albumLinks(request, artist, album, controller.signal),
    {},
  );
  assert.deepEqual(calls, ["groups"]);
});

test("untrusted destinations cannot open a host, track or search supplied by the catalog", () => {
  for (const url of [
    "http://tidal.com/album/23",
    "https://tidal.com:443/album/23",
    "https://tidal.com@evil.example/album/23",
    "https://tidal.com/track/23",
    "https://tidal.com/album/23?redirect=evil",
    "https://tidal.com/album/0",
    "https://tidal.com/album/23\n",
    "https://open.spotify.com/album/23",
    "https://open.spotify.com/track/" + spotify,
    "https://open.spotify.com/album/" + spotify + "#link",
    "https://open.spotify.com.evil.example/album/" + spotify,
    "https://open.qobuz.com/album/%2F" + qobuz,
    "https://www.qobuz.com/en-us/album/../" + qobuz,
    "javascript:alert(1)",
    null,
  ])
    assert.equal(identify(url), undefined);
  assert.equal(
    identify("https://play.qobuz.com/album/" + qobuz).albumId,
    qobuz,
  );
  assert.match(artworkError("HTTP 429. Retry after: 12"), /rate limit.*12 s/);
  assert.match(artworkError("HTTP 503"), /MusicBrainz.*busy/);
  assert.match(artworkError("timeout", true), /Cover Art Archive.*too long/);
  assert.match(artworkError("offline"), /connection/);
  assert.ok(!artworkError("raw secret message").includes("secret"));
});

async function view(t, client) {
  const server = await readerServer(t, client === "Android");
  const base = server.resolvedUrls.local[0];
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/sbin/chromium",
  });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport:
      client === "Live"
        ? { width: 1280, height: 740 }
        : { width: 320, height: 680 },
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", (route) => {
    if (route.request().url().startsWith(base)) return route.continue();
    errors.push(route.request().resourceType());
    return route.abort();
  });
  t.after(() => assert.deepEqual(errors, []));
  await page.addInitScript(
    ({ artist, album, group, release, client }) => {
      window.catalog = [];
      window.opens = [];
      window.problem = "HTTP 429. Retry after: 12";
      const cover =
        "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
      const song = { artist, title: "Half Past Two", id: 14 };
      window.track = {
        ...song,
        id: "14",
        album,
        art: cover,
        player: "Fixture",
        position: 1500,
        duration: 91000,
        playing: false,
      };
      const info = { albumId: 3, albumName: album, albumArtist: artist, cover };
      const results = {
        connected: true,
        has_token: true,
        search: [song],
        song: info,
        notes: [],
        album: { description: "Sleeve notes" },
      };
      function groups() {
        const data = { "release-groups": [group], count: 1 };
        if (window.hold)
          return new Promise((resolve) => {
            window.finish = () => resolve(data);
          });
        if (window.problem) throw Error(window.problem);
        return data;
      }
      function artwork(args) {
        window.catalog.push(args);
        switch (args.action) {
          case "groups":
            return groups();
          case "links":
            return { releases: [release], "release-count": 1 };
          case "editions":
            return {
              releases: [{ ...release, "cover-art-archive": { count: 1 } }],
            };
          default:
            if (window.imageError) throw Error("HTTP 503");
            return { images: [] };
        }
      }
      function genius(args) {
        if (args.query) return results.search;
        if (args.song) return results.notes;
        if (args.overview) return info;
        return results.album;
      }
      function command(action, arg) {
        switch (action) {
          case "artwork":
            return artwork(arg);
          case "open_album":
            window.opens.push(arg);
            if (window.failOpen) throw Error("Unavailable");
            return true;
          case "playback":
            return structuredClone(window.track);
          case "genius":
            return genius(arg);
          default:
            return results[action] ?? null;
        }
      }
      if (client === "Android")
        window.LinerAndroid = {
          request(id, name, value) {
            try {
              window.linerReply(
                id,
                command(
                  name,
                  ["artwork", "open_album"].includes(name)
                    ? JSON.parse(value)
                    : value,
                ),
              );
            } catch (e) {
              window.linerReply(id, e.message);
            }
          },
        };
      else
        window.__TAURI_INTERNALS__ = {
          invoke: async (cmd, args) => command(cmd, args?.destination ?? args),
        };
    },
    { artist, album, group, release, client },
  );
  await page.goto(
    base + { Live: "", Android: "phone.html", Desktop: "reader.html" }[client],
  );
  if (client === "Live")
    await page
      .getByText("Sleeve notes", { exact: true })
      .waitFor({ state: "attached" });
  if (client !== "Live") {
    await page.getByRole("searchbox").fill(artist);
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page.getByText("Half Past Two · North Loop").click();
  }
  return page;
}

test("a late catalog reply cannot resolve links for a different album", async (t) => {
  const page = await view(t, "Live");
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("About the album").click();
  await page.evaluate(() => {
    window.hold = true;
  });
  await button("Find album links").click();
  await page.waitForFunction(() => !!window.finish);
  await page.evaluate(() => {
    window.track = {
      ...window.track,
      id: "15",
      title: "Westbound",
      album: "Across Town",
    };
  });
  await page.getByRole("heading", { level: 1, name: "Westbound" }).waitFor();
  await page.evaluate(() => window.finish());
  await button("About the album").click();
  await page
    .getByRole("dialog")
    .getByRole("heading", { name: "Across Town" })
    .waitFor();
  await button("Find album links").waitFor();
  assert.deepEqual(
    await page.evaluate(() => window.catalog.map((v) => v.action)),
    ["groups"],
  );
  assert.deepEqual(await page.evaluate(() => window.opens), []);
});

for (const client of ["Live", "Android", "Desktop"])
  test(
    client +
      " shows service-specific failures, retries the selected edition and opens only chosen destinations",
    async (t) => {
      const page = await view(t, client);
      const button = (name) => page.getByRole("button", { name, exact: true });
      await button("About the album").click();
      const links = page.getByRole("region", { name: "Streaming services" });
      await links.getByText(/MusicBrainz/).waitFor();
      assert.deepEqual(await page.evaluate(() => window.catalog), []);
      await button("Find album links").focus();
      await page.keyboard.press("Enter");
      await links
        .getByRole("status")
        .filter({ hasText: /rate limit.*12 s/ })
        .waitFor();
      await button("Search Qobuz").click();
      assert.deepEqual(await page.evaluate(() => window.opens), [
        { service: "Qobuz", search: "North Loop Night Service" },
      ]);
      await page.evaluate(() => (window.problem = ""));
      await button("Retry album lookup").click();
      for (const service of ["TIDAL", "Spotify", "Qobuz"])
        await button("Open on " + service).click();
      assert.deepEqual(await page.evaluate(() => window.opens.slice(1)), [
        { service: "TIDAL", albumId: "92" },
        { service: "Spotify", albumId: spotify },
        { service: "Qobuz", albumId: qobuz },
      ]);
      assert.deepEqual(await page.evaluate(() => window.catalog.slice(1)), [
        {
          action: "groups",
          value: 'releasegroup:"night service" AND artist:"north loop"',
        },
        { action: "links", value: id },
      ]);
      assert.ok(await links.evaluate((el) => el.scrollWidth <= el.clientWidth));
      await page.evaluate(() => (window.failOpen = true));
      await button("Open on Spotify").click();
      await links.getByRole("alert").filter({ hasText: "Spotify" }).waitFor();
      await page.keyboard.press("Escape");
      await page.evaluate(() => (window.problem = "HTTP 503"));
      await button("View album artwork").click();
      const gallery = page.getByRole("dialog", { name: "Album artwork" });
      await gallery.getByText(/MusicBrainz.*busy/).waitFor();
      for (const [problem, status] of [
        ["HTTP 429", /MusicBrainz.*rate limit/],
        ["Cannot reach artwork service", /Check your connection/],
        ["Artwork lookup timed out", /too long/],
      ]) {
        await page.evaluate((p) => (window.problem = p), problem);
        await gallery.getByRole("button", { name: "Retry" }).click();
        await gallery.getByText(status).waitFor();
      }
      await page.evaluate(() => {
        window.problem = "";
        window.imageError = true;
      });
      await gallery.getByRole("button", { name: "Retry" }).click();
      await gallery.getByText(/Cover Art Archive.*busy/).waitFor();
      await gallery.getByLabel("Physical edition").waitFor();
      await page.evaluate(() => (window.imageError = false));
      await gallery.getByRole("button", { name: "Retry" }).click();
      await gallery.getByText(/No approved scans/).waitFor();
      assert.deepEqual(
        await page.evaluate(() =>
          window.catalog.slice(-2).map((c) => c.action),
        ),
        ["images", "images"],
      );
      await gallery.getByRole("button", { name: "Close artwork" }).click();
    },
  );
