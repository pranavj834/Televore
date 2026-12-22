// A short list of labelled details. Missing values are simply left out.
export default function Facts({ items }: { items: [label: string, value: string | null][] }) {
  const present = items.filter((item): item is [string, string] => item[1] !== null);
  if (present.length === 0) return null;
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-4">
      {present.map(([label, value]) => (
        <div key={label}>
          <dt className="eyebrow">{label}</dt>
          <dd className="mt-1 font-medium wrap-anywhere">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
