// An original, fictional record. The capture never needs a player or an API key.
import { readFile } from "node:fs/promises";

const artist = "North Loop";
const album = "Night Service";
const date = "September 14, 1996";
const lines = [
  "The ticket booth is lit from underneath",
  "A little square of daylight in the street",
  "The woman in the window knows my name",
  "She slides a paper moon beneath the glass",
  "I pay in change and let the first train pass",
  "Somewhere down the tunnel, someone laughs",
  "Two brass rails hum a quarter tone apart",
  "The local takes the long way after dark",
  "At half past two the river changes sides",
  "One bend and every window fills with light",
  "I watch the city turn from red to white",
  "At Mercer there's a piano on the stairs",
  "The night crew left a folded coat up there",
  "A coffee cup is keeping time in pairs",
  "The driver knows the names of all the stops",
  "And calls them out like friends he used to know",
  "By morning we'll be back where we began",
  "With nowhere in particular to go",
];
const notes = [
  [
    0,
    1,
    "sideA",
    16,
    "accepted",
    "The opening image puts the only daylight in the song underground. The booth is still lit long after the shops above it have closed.",
  ],
  [
    3,
    4,
    "needle_drop",
    -2,
    null,
    "The paper moon could be a return ticket. Old ticket machines punched a little crescent into one corner.",
  ],
  [
    8,
    9,
    "North Loop",
    24,
    "verified",
    "We used to take the last train out to the end of the line. It doubles back by the water, so the river jumps from one window to the other.\n\nThat turn is where the horns come in. We recorded them twice and put one take in each ear.",
  ],
  [
    11,
    12,
    "eastbound",
    0,
    null,
    "The piano on the stairs turns up again on the back of the sleeve. You can just make out a dark coat on the top step.",
  ],
  [
    13,
    13,
    "trackseven",
    7,
    "accepted",
    "Listen for the two little clicks just before the drums return. They come from a cup rattling on the metal window ledge.",
  ],
  [
    14,
    15,
    "west_gate",
    5,
    null,
    "The driver stretches each name to fill the gap between the last two chords. The final stop is the one where the story began.",
  ],
];
const release = "10000000-0000-4000-8000-000000000001";

export const example = {
  track: {
    id: "night-service",
    source: "SONE",
    player: "org.mpris.MediaPlayer2.io.github.lullabyX.sone",
    session: null,
    seekKey: "fixture",
    positionKnown: true,
    title: "Half Past Two",
    artist,
    album,
    albumArtist: artist,
    duration: 183000,
    position: 38500,
    playing: false,
    date,
  },
  song: {
    description:
      "North Loop recorded the last train across the river on a pocket tape deck. On the opening track of Night Service, the wheels keep time until the drums take over.",
    date,
    albumId: 1,
    albumName: album,
    albumArtist: artist,
  },
  album: {
    name: album,
    artist,
    date,
    description:
      "Each side of Night Service follows one train journey. Side A heads out of the city after midnight. Side B makes the return trip just before dawn.\n\nThe band recorded the rhythm section live in a rehearsal room above the station. Between takes they lowered a microphone out of the window to catch the announcements from the platform below.",
  },
  lrc: lines
    .map((line, i) => {
      const time = i * 4 + 5;
      return `[0${Math.floor(time / 60)}:${String(time % 60).padStart(2, "0")}]${line}`;
    })
    .join("\n"),
  notes: notes.map(([start, end, author, votes, state, body], index) => ({
    id: index + 1,
    fragment: lines.slice(start, end + 1).join(" "),
    author,
    votes,
    state,
    body,
  })),
  artwork: {
    groups: {
      "release-groups": [
        {
          id: release,
          title: album,
          "primary-type": "Album",
          "artist-credit": [{ name: artist }],
        },
      ],
    },
    editions: {
      releases: [
        {
          id: release,
          country: "US",
          date: "1996",
          media: [{ format: "12 inch Vinyl" }],
          "cover-art-archive": { count: 4, front: true },
        },
      ],
    },
    images: {
      images: ["Back", "Spine", "Label A", "Label B"].map((type, i) => ({
        approved: true,
        front: false,
        types: [type],
        image: `https://coverartarchive.org/release/${release}/${i + 1}.jpg`,
      })),
    },
  },
};

// Draw the fictional sleeve with the same locally licensed type as the site.
export async function exampleCover(browser) {
  const font = await readFile(
    new URL("../site/fonts/anton.woff2", import.meta.url),
  );
  const page = await browser.newPage();
  try {
    return await page.evaluate(async (data) => {
      const face = new FontFace("Anton", `url(data:font/woff2;base64,${data})`);
      document.fonts.add(await face.load());
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1200;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#132735";
      ctx.fillRect(0, 0, 1200, 1200);
      ctx.fillStyle = "#ed5034";
      ctx.beginPath();
      ctx.arc(890, 290, 228, 0, Math.PI * 2);
      ctx.fill();
      for (let i = 0; i < 45; i++) {
        ctx.lineWidth = 9;
        ctx.strokeStyle = i % 9 === 0 ? "#ed5034" : "#eec379";
        ctx.beginPath();
        ctx.moveTo(-50, 385 + i * 26);
        ctx.bezierCurveTo(
          520,
          370 + i * 13,
          540,
          1210 + i * 16,
          1260,
          410 + i * 22,
        );
        ctx.stroke();
      }
      ctx.fillStyle = "#fff0cc";
      ctx.font = "178px Anton";
      ctx.fillText("NIGHT", 46, 194);
      ctx.fillText("SERVICE", 46, 366);
      ctx.fillStyle = "#132735";
      ctx.fillRect(0, 1024, 414, 138);
      ctx.fillStyle = "#fff0cc";
      ctx.font = "74px Anton";
      ctx.fillText("NORTH LOOP", 48, 1127);
      return canvas.toDataURL("image/png");
    }, font.toString("base64"));
  } finally {
    await page.close();
  }
}
