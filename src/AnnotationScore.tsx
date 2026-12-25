import type { Note } from "./timing.ts";

// Genius assigns editorial states to individual annotations, not their authors.
export function AnnotationCredit({ note }: { note: Note }) {
  const state =
    note.verified === true || note.state === "verified"
      ? "Verified"
      : note.state === "accepted"
        ? "Accepted"
        : null;
  return (
    <>
      <span className="by">{note.author || "Genius community"}</span>
      {state && <span className="annotation-state">{state}</span>}
      <AnnotationScore votes={note.votes} />
    </>
  );
}

function AnnotationScore({ votes }: { votes?: number | null }) {
  if (typeof votes !== "number" || !Number.isSafeInteger(votes)) return null;
  const tone = votes < 0 ? "low" : votes > 0 ? "high" : "flat";
  const label = "Genius vote score: " + votes;
  const value = votes > 0 ? "+" + votes : String(votes).replace("-", "−");
  return (
    <span
      className={"annotation-score " + tone}
      title={label}
      aria-label={label}
    >
      {value}
    </span>
  );
}
