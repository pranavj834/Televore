import { connection } from "next/server";
import prisma from "@/lib/prisma";

export default async function ShowsPage() {
  // Wait for a real request, so the list is read from the database on each
  // visit instead of being saved into the page at build time.
  await connection();

  const shows = await prisma.show.findMany({
    select: { id: true, title: true },
  });

  // Prisma's orderBy can't ignore case, so sort here instead.
  shows.sort((a, b) =>
    a.title.localeCompare(b.title, "en", { sensitivity: "base" }),
  );

  return (
    <div>
      <h1 className="text-3xl font-bold">Shows</h1>
      {shows.length === 0 ? (
        <p className="mt-3 text-gray-600">There are no shows here yet.</p>
      ) : (
        <>
          <ul className="mt-6 divide-y divide-gray-200 rounded-lg border border-gray-200 bg-white">
            {shows.map((show) => (
              <li key={show.id} className="px-4 py-3">
                {show.title}
              </li>
            ))}
          </ul>
          {/* Required by the catalog's license; see prisma/data/README.md. */}
          <p className="mt-4 text-sm text-gray-600">
            Show data from{" "}
            <a href="https://www.tvmaze.com" className="underline">
              TVmaze
            </a>
            , licensed under{" "}
            <a
              href="https://creativecommons.org/licenses/by-sa/4.0/"
              className="underline"
            >
              CC BY-SA 4.0
            </a>
            .
          </p>
        </>
      )}
    </div>
  );
}
