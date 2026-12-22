import { paragraphs } from "@/lib/catalog/format";

// A description in paragraphs, or a quiet note when there isn't one.
export default function Description({
  text,
  missing,
  large = false,
}: {
  text: string | null;
  missing: string;
  large?: boolean;
}) {
  const parts = paragraphs(text);
  if (parts.length === 0) return <p className="text-ink-soft italic">{missing}</p>;
  return (
    <div className={`space-y-3 leading-relaxed text-pretty ${large ? "text-lg" : ""}`}>
      {parts.map((part, index) => (
        <p key={index} className="whitespace-pre-line">
          {part}
        </p>
      ))}
    </div>
  );
}
