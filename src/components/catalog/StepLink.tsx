import Link from "next/link";

// A "previous" or "next" link with what it leads to. When there is nothing in
// that direction, an empty space keeps the other links where they were.
export default function StepLink({
  direction,
  href,
  label,
  title,
}: {
  direction: "previous" | "next";
  href: string | null;
  label: string;
  title: string | null;
}) {
  if (href === null || title === null) return <div aria-hidden="true" />;
  const isNext = direction === "next";
  return (
    <Link
      href={href}
      rel={isNext ? "next" : "prev"}
      className={`group block rounded-2xl border border-line bg-white/60 px-4 py-3 transition-colors hover:border-ink hover:bg-ink hover:text-paper ${
        isNext ? "text-right" : ""
      }`}
    >
      <span className="block text-xs font-semibold tracking-[0.14em] text-ink-soft uppercase group-hover:text-paper/75">
        {isNext ? `${label} →` : `← ${label}`}
      </span>
      <span className="mt-0.5 block truncate font-display text-lg font-semibold">{title}</span>
    </Link>
  );
}
