import Link from "@/components/shell/Link";
import Icon from "@/components/shell/Icon";

// Above the name of a season or episode: what it's part of.
export default function Trail({ items }: { items: { label: string; href: string }[] }) {
  return (
    <nav aria-label="Breadcrumb" className="trail">
      <ol>
        {items.map(({ label, href }, index) => (
          <li key={href}>
            {index > 0 && <Icon name="right" />}
            <Link href={href}>{label}</Link>
          </li>
        ))}
      </ol>
    </nav>
  );
}
