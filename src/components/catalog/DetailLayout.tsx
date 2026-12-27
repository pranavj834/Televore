// The frame shared by the show, season and episode pages: details on the left,
// lists and navigation on the right. One column on small screens.
export default function DetailLayout({
  details,
  children,
}: {
  details: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-x-12 gap-y-12 lg:grid-cols-[19rem_minmax(0,1fr)]">
      <div className="min-w-0 space-y-8">{details}</div>
      <div className="min-w-0 space-y-10">{children}</div>
    </div>
  );
}
