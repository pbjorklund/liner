import assert from "node:assert/strict";
import test from "node:test";
import { dictionary } from "cmu-pronouncing-dictionary";
import { lyricLines, phrases } from "../src/barLyrics.ts";
import { rhymes } from "../src/barRhymes.ts";

function analyze(
  text,
  filter = "both",
  edits = {},
  near = false,
  dict = dictionary,
) {
  const lines = lyricLines(text, undefined, 0);
  const rows = phrases(lines, edits, dict);
  const result = rhymes(rows, dict, filter, near);
  const keys = (prefix) =>
    rows.flatMap((row) =>
      row.units
        .filter((unit) =>
          result.families.get(unit.id)?.some((key) => key.startsWith(prefix)),
        )
        .map((unit) => unit.text.trim()),
    );
  return { ...result, keys };
}

test("end schemes follow consecutive lines, not fixed groups of four or repeated spelling", () => {
  for (const [text, letters] of [
    ["rain train", "AA"],
    ["rain train plain", "AAA"],
    ["rain train plain lane", "AAAA"],
    ["rain train night light", "AABB"],
    ["night rain light train", "ABAB"],
    ["night rain train light", "ABBA"],
    ["rain train night light plain", "AABBA"],
    ["night rain door light train floor", "ABCABC"],
    ["night light rain door floor train", "AABCCB"],
    ["night rain light train floor door", "ABABCC"],
    ["beam rain door train", "–A–A"],
    ["rain beam train door", "A–A–"],
  ]) {
    const result = analyze(text.split(" ").join("\n"));
    const scheme = result.schemes.get(0);
    assert.equal(scheme?.letters, letters, text);
    assert.equal(result.schemes.get(letters.length - 1), scheme);
    assert.equal(result.schemes.size, letters.length);
    for (const key of scheme.keys.filter(Boolean))
      assert.ok(result.colors.has(key));
  }
  const text =
    "bell\nnight\nrain\nlight\ntrain\n[Instrumental]\nblue\ncrew\ndoor\nfloor";
  const { schemes } = analyze(text);
  assert.equal(schemes.has(0), false);
  assert.equal(schemes.get(1).letters, "ABAB");
  assert.equal(schemes.has(5), false);
  assert.equal(schemes.get(6).letters, "AABB");
  for (const source of [
    "rain\n[Instrumental]\ntrain",
    "rain\n[Hook]\ntrain",
    "[00:00]rain\n[00:00]train",
    "echo\necho",
    "read\nred",
    "life\nlight",
    "rain and\nblue and\ncat and",
  ])
    assert.equal(analyze(source).schemes.size, 0, source);
});
test("endings, pronunciation, manual links and filters also control the scheme", () => {
  assert.equal(
    analyze("read\nred", "ends", {
      "0:0": { pronunciation: "R EH1 D" },
    }).schemes.get(0).letters,
    "AA",
  );
  assert.equal(
    analyze("night\nlight", "ends", { "0:0": { family: "" } }).schemes.size,
    0,
  );
  assert.equal(
    analyze("night\nlight", "ends", { "0:0": { ending: false } }).schemes.size,
    0,
  );
  assert.equal(
    analyze("night blue\nlight", "ends", {
      "0:0": { ending: true },
    }).schemes.get(0).letters,
    "AA",
  );
  const edits = { "0:0": { family: "@mine" }, "1:0": { family: "@mine" } };
  assert.equal(
    analyze("Zaxx\nWibb", "both", edits, false, {}).schemes.get(1).letters,
    "AA",
  );
  for (const filter of ["off", "internal"])
    assert.equal(analyze("night\nlight", filter).schemes.size, 0);
  assert.equal(analyze("life\nlight", "ends", {}, true).schemes.size, 0);
});
test("a changing consonant inside an unstressed tail is a slant suggestion, never an exact rhyme", () => {
  const text = "weakness\nsweetness\nlisten\nglisten";
  assert.deepEqual(analyze(text).keys("near:"), []);
  const near = analyze(text, "both", {}, true);
  assert.equal(near.keys("near:").join(""), "weaknesssweetness");
  assert.equal(near.schemes.get(0), undefined);
  assert.equal(near.schemes.get(2).letters, "AA");
  assert.deepEqual(analyze(text, "internal", {}, true).keys("near:"), []);
  assert.deepEqual(
    analyze(
      "weakness\nsweetness",
      "both",
      { "0:0": { family: "" } },
      true,
    ).keys("near:"),
    [],
  );
});
test("repetition, alliteration and assonance require local evidence and do not manufacture rhymes", () => {
  assert.deepEqual(analyze("still steady stone").keys("onset:S"), [
    "still",
    "stea",
    "stone",
  ]);
  assert.deepEqual(analyze("cat kite cloud").keys("onset:K"), [
    "cat",
    "kite",
    "cloud",
  ]);
  assert.deepEqual(analyze("cat city crest").keys("onset:"), []);
  assert.deepEqual(analyze("still still stone").keys("onset:"), []);
  assert.deepEqual(analyze("keep green leaves").keys("vowel:IY"), [
    "keep",
    "green",
    "leaves",
  ]);
  assert.deepEqual(analyze("glow snow flow").keys("vowel:"), []);
  assert.deepEqual(analyze("dance fence prince").keys("coda:N S"), [
    "dance",
    "fence",
    "prince",
  ]);
  assert.deepEqual(analyze("glance dance stance").keys("coda:"), []);
  assert.deepEqual(analyze("fence dense instance").keys("coda:N S"), [
    "fence",
    "dense",
    "stance",
  ]);
  assert.deepEqual(analyze("cat kite cloud", "ends").keys("onset:"), []);
  assert.deepEqual(
    analyze("cat kite cloud", "internal", { "0:4": { family: "" } }).keys(
      "onset:",
    ),
    [],
  );
  assert.deepEqual(
    analyze("cat kite cloud", "both", {}, false, {}).keys("onset:"),
    [],
  );
  const repeated = analyze(
    "Signal blue rain\nSignal red rain\nSignal green rain",
  );
  assert.equal(repeated.keys("start:").join(""), "SignalSignalSignal");
  assert.equal(repeated.keys("close:").length, 3);
  assert.equal(repeated.schemes.size, 0);
  assert.deepEqual(
    analyze("I I is is it's it's\nand then\nand then").keys("repeat:"),
    [],
  );
  assert.equal(analyze("Round round round").keys("repeat:").length, 3);
});

test("a repeated line keeps its phrase, but the end sound takes the scheme color", () => {
  const map = analyze(
    "Silver night\nWarm rain\nPale light\nLast train\n[Instrumental]\nSilver night",
  );
  const keys = map.families.get("0:7");
  assert.equal(keys[0], map.schemes.get(0).keys[0]);
  assert.ok(keys.includes("repeat:silver night"));
  assert.equal(map.families.get("0:0")[0], "repeat:silver night");
});
test("a recurring word can return after several lines without becoming an end rhyme", () => {
  const motif = analyze("Telescope\nTurn the wheel\nA telescope");
  assert.equal(
    motif.keys("motif:").join("").toLowerCase(),
    "telescopetelescope",
  );
  assert.equal(motif.schemes.size, 0);
  assert.equal(
    analyze("A telescope\nTurn the wheel\nA telescope").keys("motif:").length,
    0,
  );
});
