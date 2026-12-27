import test from "node:test";
import assert from "node:assert/strict";
import { dictionary } from "cmu-pronouncing-dictionary";
import { lyricLines, phrases } from "../src/barLyrics.ts";
import { rhymes } from "../src/barRhymes.ts";

function analyze(text, filter = "both", changes = {}, near = false) {
  const rows = phrases(lyricLines(text, undefined, 0), changes, dictionary);
  const result = rhymes(rows, dictionary, filter, near);
  const keys = rows.flatMap((row) =>
    row.units.map((u) => result.families.get(u.id) ?? []),
  );
  return { keys, colors: result.colors };
}

test("an intervening end rhyme doesn't hide a valid internal match on either side", () => {
  for (const lines of [
    ["blue door", "through", "crew"],
    ["crew", "through", "blue door"],
  ]) {
    const { keys } = analyze(lines.join("\n"), "internal");
    const expected = lines.flatMap((l) =>
      l.split(" ").map((w) => w !== "door"),
    );
    assert.deepEqual(
      keys.map((k) => k.includes("UW1")),
      expected,
    );
  }
});
test("internal slant suggestions require an interior word within three lines", () => {
  const ends = "cat\ncap";
  assert.ok(
    analyze(ends, "ends", {}, true).keys.every((k) =>
      k.some((f) => f.startsWith("near:")),
    ),
  );
  assert.ok(
    analyze(ends, "internal", {}, true).keys.every((k) => k.length === 0),
  );
  const { keys } = analyze(
    "cat door\ncap\nsun\nmoon\ncap",
    "internal",
    {},
    true,
  );
  assert.ok(keys[0].some((k) => k.startsWith("near:")));
  assert.deepEqual(keys[0], keys[2]);
  assert.deepEqual(keys.at(-1), []);
});
test("two overlapping fragments are not two complete performances of a longer phrase", () => {
  const { keys } = analyze("Red sky red sky red!");
  assert.ok(keys.slice(0, 4).every((k) => k.includes("repeat:red sky")));
  assert.ok(keys.every((k) => !k.includes("repeat:red sky red")));
  assert.ok(!keys.at(-1).some((f) => f.startsWith("repeat:")));
  const repeated = analyze("Red sky red\nRed sky red").keys;
  assert.ok(repeated.every((k) => k.includes("repeat:red sky red")));
});
test("opening sounds, runs and exact repetitions keep stable colors without swallowing a manual unlink", () => {
  const text =
    "Overwhelmed in overdrive\nRound round round\npaper boats drift\npaper boats drift";
  const { keys, colors } = analyze(text);
  const prefix = keys[0].find((k) => k.startsWith("prefix:"));
  assert.ok(prefix && keys[1].includes(prefix));
  const words = keys.filter((k) => k.includes("repeat:round"));
  assert.equal(words.length, 3);
  const repeat = "repeat:paper boats drift";
  assert.equal(keys.filter((k) => k.includes(repeat)).length, 8);
  const internal = analyze(text, "internal");
  assert.ok(colors.get(repeat));
  assert.equal(internal.colors.get(repeat), colors.get(repeat));
  const noRepeat = analyze("Round round round", "both", {
    "0:6": { family: "" },
  });
  assert.deepEqual(noRepeat.keys[1], []);
  assert.ok(analyze(text, "off").keys.every((k) => k.length === 0));
});

test("confirming a suggested sound keeps the participants, including the rest of a split word", () => {
  for (const [source, prefix, id] of [
    ["paper sail\npaper sail", "repeat:", "0:0"],
    ["cat\ncap", "near:", "0:0"],
    ["overdrive overwhelmed", "prefix:", "0:1"],
    ["blue bird\nnew word", "UW1|", "0:0"],
    ["tonight\nbright", "AY1 T", "0:2"],
  ]) {
    const parts = phrases(lyricLines(source, undefined, 0), {}, dictionary);
    const before = rhymes(parts, dictionary, "both", true);
    const family = before.families.get(id)?.find((f) => f.startsWith(prefix));
    assert.ok(family, source);
    const after = analyze(source, "both", { [id]: { family } }, true);
    const units = parts.flatMap((p) => p.units);
    const wasLinked = units.map(
      (u) => !!before.families.get(u.id)?.includes(family),
    );
    assert.deepEqual(
      after.keys.map((keys) => keys.includes(family)),
      wasLinked,
      source,
    );
    assert.equal(after.keys[units.findIndex((u) => u.id === id)][0], family);
  }
});

test("a listener can choose a secondary sound without silencing the other suggestions", () => {
  const text = "blue bird\nnew word";
  const before = analyze(text);
  assert.deepEqual(before.keys[0], ["UW1|ER1 D", "UW1"]);
  assert.deepEqual(
    analyze(text, "both", { "0:0": { family: "UW1" } }).keys[0],
    ["UW1", "UW1|ER1 D"],
  );
});

test("exact internal rhyme membership agrees with a pairwise oracle across dense repeated endings", () => {
  // Four words from one rhyme family, a different final word to mark an
  // internal occurrence, varied distances, and many identical spellings.
  const names = ["blue", "crew", "through", "true"];
  let seed = 1489;
  const random = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let trial = 0; trial < 60; trial++) {
    const rows = Array.from({ length: 15 }, () => ({
      name: names[Math.floor(random() * 4)],
      ending: random() < 0.7,
    }));
    const input = rows
      .map(({ name, ending }) => name + (ending ? "" : " door"))
      .join("\n");
    for (const filter of ["both", "internal", "ends"]) {
      const shape = phrases(lyricLines(input, undefined, 0), {}, dictionary);
      const { families } = rhymes(shape, dictionary, filter);
      const actual = shape.map(
        (p) => families.get(p.units[0].id)?.includes("UW1") ?? false,
      );
      const expected = rows.map((r, i) =>
        rows.some(
          (s, j) =>
            r.name !== s.name &&
            (r.ending && s.ending
              ? filter !== "internal"
              : filter !== "ends" && Math.abs(i - j) <= 3),
        ),
      );
      assert.deepEqual(actual, expected, `trial ${trial}, ${filter}`);
    }
  }
});
