// Required by the catalog's license; see prisma/data/README.md.
export default function TvmazeCredit({ href = "https://www.tvmaze.com" }: { href?: string | null }) {
  return (
    <p className="text-xs leading-relaxed text-ink-soft">
      Show information and artwork from{" "}
      <a href={href ?? "https://www.tvmaze.com"} className="underline underline-offset-2 hover:text-pop">
        TVmaze
      </a>
      , licensed under{" "}
      <a
        href="https://creativecommons.org/licenses/by-sa/4.0/"
        className="underline underline-offset-2 hover:text-pop"
      >
        CC BY-SA 4.0
      </a>
      .
    </p>
  );
}
