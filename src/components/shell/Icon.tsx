// The line icons, all drawn on 24 by 24.
const ICONS = {
  search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  mark: <path d="M6 4h12v16l-6-4.5L6 20z" />,
  x: <path d="M6 6l12 12M18 6 6 18" />,
  pen: <path d="M4 20h4L19 9l-4-4L4 16z" />,
  bin: <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />,
  left: <path d="m14.5 6-6 6 6 6" />,
  right: <path d="m9.5 6 6 6-6 6" />,
  up: <path d="M12 19V5M6 11l6-6 6 6" />,
  down: <path d="M12 5v14M6 13l6 6 6-6" />,
  grip: <path d="M9 5.5h.01M9 12h.01M9 18.5h.01M15 5.5h.01M15 12h.01M15 18.5h.01" strokeWidth="3.2" strokeLinecap="round" />,
  dots: <path d="M5.5 12h.01M12 12h.01M18.5 12h.01" strokeWidth="3.4" strokeLinecap="round" />,
  play: <path d="M8 5.5v13l10.5-6.5z" />,
  stop: <rect x="6.5" y="6.5" width="11" height="11" rx="1.5" />,
  home: <path d="M4 11 12 4l8 7v9H4z" />,
  shows: <><rect x="3" y="5" width="18" height="12" rx="2" /><path d="M9 21h6" /></>,
  diary: <><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M9 3v18" /></>,
  library: <path d="M5 4v16M10 4v16M15 4.5 19.5 20" />,
};
export type IconName = keyof typeof ICONS;

export default function Icon({ name, filled = false }: { name: IconName; filled?: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={filled ? "i filled" : "i"}>
      {ICONS[name]}
    </svg>
  );
}
