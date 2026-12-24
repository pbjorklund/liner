import "./annotation.css";
import { memo } from "react";

export const AnnotationBody = memo(function AnnotationBody({
  text,
}: {
  text: string;
}) {
  const paragraphs = text
    .trim()
    .replace(/\r\n?/g, "\n")
    .split(/\n(?:[^\S\n]*\n)+/);
  return (
    <div className="body annotation-body">
      {paragraphs.map((paragraph, i) => (
        <p key={i}>{paragraph}</p>
      ))}
    </div>
  );
});
