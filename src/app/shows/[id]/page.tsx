export default async function ShowDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  return (
    <div>
      <h1 className="text-3xl font-bold">Show Detail</h1>
      <p className="mt-3 text-gray-600">
        Showing details for show ID: <span className="font-mono">{id}</span>
      </p>
      <p className="mt-1 text-gray-500">
        Seasons, episodes, ratings, and reviews will appear here.
      </p>
    </div>
  );
}
