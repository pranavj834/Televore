"use client";

import { useRouter } from "next/navigation";
import { useEffect, useOptimistic, useState, useTransition } from "react";
import Icon from "@/components/shell/Icon";
import { showsPath, SORTS, type Place, type Sort } from "@/lib/catalog/browse";

// The genre and the order of the list. Both are in the address, so they stay when
// going back, and cover the whole catalog. The genres come later than the page, and
// aren't waited for: a slow database would hold up the loading message as well.
export default function ShowFilters({ genres: coming, place }: { genres: Promise<string[]>; place: Place }) {
  const [genres, setGenres] = useState<string[]>([]);
  useEffect(() => {
    let isOld = false;
    coming.then((names) => !isOld && names.length > 0 && setGenres(names), () => {});
    return () => {
      isOld = true;
    };
  }, [coming]);

  const router = useRouter();
  const { query = "", filter = null } = place;
  // What was chosen stays chosen while the shows for it are on their way.
  const [{ genre = null, sort = null }, choose] = useOptimistic(place);
  const [, start] = useTransition();
  const go = (chosen: Partial<Place>) =>
    start(() => {
      const next = { query, genre, sort, ...chosen };
      choose(next);
      router.push(showsPath(next));
    });
  // Also one that isn't in the catalog, from an old address: it can be changed here.
  const options = genre !== null && !genres.includes(genre) ? [genre, ...genres] : genres;
  return (
    <>
      <span className="select">
        <select name="genre" aria-label="Genre" value={genre ?? ""} onChange={(event) => go({ genre: event.target.value || null, filter })}>
          <option value="">All genres</option>
          {options.map((name) => <option key={name}>{name}</option>)}
        </select>
        <Icon name="right" />
      </span>
      <span className="select">
        <select
          name="sort"
          aria-label="Order"
          value={sort ?? ""}
          onChange={(event) => go({ sort: (event.target.value || null) as Sort | null })}
        >
          {query !== "" && <option value="">Best match</option>}
          {Object.entries(SORTS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <Icon name="right" />
      </span>
    </>
  );
}
