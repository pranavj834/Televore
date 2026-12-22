// Artwork and title at the top of the left column. On small screens the
// artwork sits beside the title rather than filling the screen.
export default function TitleBlock({
  artwork,
  eyebrow,
  title,
  subtitle,
  wideArtwork = false,
}: {
  artwork: React.ReactNode;
  eyebrow: React.ReactNode;
  title: string;
  subtitle?: React.ReactNode;
  wideArtwork?: boolean;
}) {
  return (
    <div className={`flex gap-5 lg:block ${wideArtwork ? "flex-col sm:flex-row" : "items-end"}`}>
      <div
        className={`rise shrink-0 lg:w-full ${wideArtwork ? "w-full sm:w-64" : "w-32 sm:w-44"}`}
        style={{ "--i": 0 } as React.CSSProperties}
      >
        {artwork}
      </div>
      <div className="rise min-w-0 lg:mt-7" style={{ "--i": 1 } as React.CSSProperties}>
        <div className="eyebrow">{eyebrow}</div>
        <h1 className="mt-2 font-display text-4xl leading-[1.05] font-semibold tracking-tight text-balance sm:text-5xl">
          {title}
        </h1>
        {subtitle && (
          <p className="mt-2 font-display text-xl text-ink-soft italic">{subtitle}</p>
        )}
      </div>
    </div>
  );
}
