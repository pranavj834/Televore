export default function BookmarkIcon({ filled, className = "size-5" }: { filled: boolean; className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
      <path d="M6 4h12v16.5l-6-4.5-6 4.5z" />
    </svg>
  );
}
