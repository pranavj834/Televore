import Link from "@/components/shell/Link";
import Icon from "@/components/shell/Icon";

type Step = { href: string; title: string } | null;

// To the season or episode before and after. Each keeps its side if there's no other.
export default function Steps({ of, previous, next }: { of: "season" | "episode"; previous: Step; next: Step }) {
  if (!previous && !next) return null;
  return (
    <nav aria-label={of === "season" ? "Seasons" : "Episodes"} className="steps">
      {previous && (
        <Link href={previous.href} rel="prev">
          <Icon name="left" />
          <span><span className="dim">Previous {of}</span> <b>{previous.title}</b></span>
        </Link>
      )}
      {next && (
        <Link href={next.href} rel="next">
          <span><span className="dim">Next {of}</span> <b>{next.title}</b></span>
          <Icon name="right" />
        </Link>
      )}
    </nav>
  );
}
