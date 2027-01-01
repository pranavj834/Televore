import Link from "@/components/shell/Link";
import LoadError from "@/components/LoadError";
import Picture from "@/components/catalog/Picture";
import ContinueWatching from "@/components/home/ContinueWatching";
import NothingYet from "@/components/NothingYet";
import Score from "@/components/personal/Score";
import { loadCurrentUser } from "@/lib/auth/session";
import { plural } from "@/lib/catalog/format";
import { loadForPage } from "@/lib/catalog/load";
import { formatDay } from "@/lib/personal/days";
import { getMyHome, type Home } from "@/lib/personal/queries";

export default async function HomePage() {
  const user = await loadCurrentUser("/");
  if (user.ok && !user.data) return <Welcome />;
  const loaded = user.ok ? await loadForPage(getMyHome, { where: "/", doing: "loading a home page" }) : user;
  return (
    <>
      <div className="head"><h1 className="h1">Continue watching</h1></div>
      {loaded.ok ? <Mine {...loaded.data} /> : <LoadError problem={loaded.problem} reference={loaded.reference} subject="home" />}
    </>
  );
}

function Welcome() {
  return (
    <div className="sheet none settle max-w-3xl">
      <h1 className="h1">Welcome to Televore</h1>
      <p>Your personal space to track, rate, and reflect on the TV shows you watch.</p>
      <div className="acts">
        <Link href="/sign-up" className="btn main">Create an account</Link>
        <Link href="/shows" className="btn">Browse shows</Link>
      </div>
    </div>
  );
}

function Mine({ owner, watching, saved, recent }: Home) {
  return (
    <>
      {watching.length > 0 ? (
        // The key: nothing carries over to another person.
        <ContinueWatching key={owner} shows={watching} />
      ) : (
        <NothingYet>Nothing in progress. Mark an episode as watched, and the next one appears here.</NothingYet>
      )}
      <div className="two">
        <section className="sheet" aria-labelledby="saved-heading">
          <div className="head">
            <h2 id="saved-heading" className="h2">Start something new</h2>
            <Link href="/watchlist" className="more-link">Watchlist</Link>
          </div>
          {saved.length > 0 ? (
            <ul className="four">
              {saved.map((show) => (
                <li key={show.id}>
                  <Link href={show.href}>
                    <Picture sources={[show.posterUrl]} shape="tall" label={show.title} sizes="(max-width: 760px) 46vw, 190px" />
                    <b>{show.title}</b>
                    {show.hours !== null && <span className="dim">{plural(show.hours, "hour")}</span>}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="dim">Shows you save and haven’t started appear here.</p>
          )}
        </section>
        <section className="sheet cut" aria-labelledby="recent-heading">
          <div className="head">
            <h2 id="recent-heading" className="h2">Latest in your diary</h2>
            <Link href="/diary" className="more-link">Diary</Link>
          </div>
          {recent.length > 0 ? (
            <ul className="brief">
              {recent.map((entry) => (
                <li key={entry.id}>
                  <Link href={entry.href}>
                    <Picture sources={[entry.poster]} shape="tall" label={entry.title} sizes="46px" />
                    <span>
                      <b>{entry.title}</b>
                      <span className="dim">{entry.detail ?? "Whole show"} · {formatDay(entry.finishedOn!)}</span>
                    </span>
                  </Link>
                  <Score rating={entry.rating} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="dim">What you log appears here.</p>
          )}
        </section>
      </div>
    </>
  );
}
