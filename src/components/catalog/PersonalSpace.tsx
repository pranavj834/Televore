// Where the visitor's own watched status, rating, reaction and history will go
// once accounts and watch logging exist. Until then it says so plainly: there
// are no pretend buttons, and nothing suggests that rating is expected.
const WHAT = { show: "this show", season: "this season", episode: "this episode" };

export default function PersonalSpace({ about }: { about: keyof typeof WHAT }) {
  return (
    <section
      aria-labelledby={`your-corner-${about}`}
      className="rounded-3xl border-2 border-dashed border-line bg-paper/60 p-5"
    >
      <h2 id={`your-corner-${about}`} className="flex items-center gap-2 eyebrow">
        <span aria-hidden="true" className="text-base not-italic">🍿</span>
        Your corner
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-ink-soft">
        Once you can sign in, this is where you’ll mark {WHAT[about]} as watched and see your
        watch history. Add a rating, a reaction or a note if you feel like it, or don’t. It’s
        all optional.
      </p>
    </section>
  );
}
