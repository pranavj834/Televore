import Image from "next/image";

// A blurred glow of the artwork's colors behind the top of the page. Purely
// decorative, so it is hidden from screen readers. See .backdrop in globals.css.
export default function Backdrop({ src }: { src: string | null }) {
  if (src === null) return null;
  return (
    <div aria-hidden="true" className="backdrop">
      {/* A small version is enough, since it is blurred anyway. */}
      <Image src={src} alt="" fill sizes="160px" loading="eager" />
    </div>
  );
}
