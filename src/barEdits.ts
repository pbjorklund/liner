import type { Change, Changes, Unit } from "./barLyrics.ts";
import type { Playback } from "./barSettings.ts";
import type { CueLine } from "./timing.ts";

// Only stamps in this voice constrain an edit. A marked release starts
// any intervening estimated syllables, so they also need room to sound.
export function hitWindow(
  units: Unit[],
  unit: Unit,
  line: CueLine,
  clock: Playback,
) {
  const index = units.indexOf(unit);
  const prior = units
    .slice(0, index)
    .findLast((u) => u.at !== undefined || u.end !== undefined);
  const prev = prior?.at ?? (index > 0 ? line.at : undefined);
  const next = units.slice(index + 1).find((u) => u.at !== undefined);
  const stop = Math.min(
    (clock.duration || Infinity) - clock.offset,
    next?.at ?? Infinity,
  );
  // Adjacent syllables can share an end/start boundary. If another
  // syllable comes between them it must have time to start first.
  const after = prior === units[index - 1] ? prior?.changed.end : prior?.end;
  const min = Math.max(
    -clock.offset,
    (prev ?? -Infinity) + 1,
    (after ?? -Infinity) + Number(prior !== units[index - 1]),
  );
  const needsRoom = units[index + 1] !== next;
  return {
    limit: stop - Number(needsRoom),
    allows: (at: number) => Number.isSafeInteger(at) && at >= min && at < stop,
  };
}

function joinHit(next: Changes, units: Unit[], index: number, line: CueLine) {
  const unit = units[index],
    first = units[index - 1];
  const unplaced =
    line.at === undefined &&
    !units
      .slice(0, index)
      .some((u) => u.voice === unit.voice && u.at !== undefined);
  if (unplaced && unit.changed.at !== undefined) {
    // In plain text this may be the only known onset. Move it rather than
    // leaving a hidden mark which would make an empty grid look timed.
    next[first.id] = { ...first.changed, at: unit.changed.at, end: unit.end };
    next[unit.id] = { ...next[unit.id], at: undefined, end: undefined };
  } else if (
    first.changed.at !== undefined ||
    first.changed.end !== undefined ||
    unit.changed.end !== undefined
  )
    next[first.id] = { ...first.changed, end: unit.end };
}
export function editHit(
  edits: Changes,
  units: Unit[],
  index: number,
  id: string,
  patch: Change,
  line: CueLine,
): Changes {
  const unit = units[index];
  const next = { ...edits, [id]: { ...edits[id], ...patch } };
  // A split keeps the onset on the first piece and moves a marked release
  // to the last. Don't turn the new piece's estimated time into an edit.
  if (patch.split && unit.changed.end !== undefined) {
    next[unit.id] = { ...unit.changed, end: undefined };
    next[id].end = unit.changed.end;
  }
  if (patch.join) joinHit(next, units, index, line);
  return next;
}
