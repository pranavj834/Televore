import { pageColorsOf, type Color } from "@/lib/design/colors";

// Colors the ground of a page after a show (see shell.css). The numbers come from
// our own files, never from a visitor.
export default function PageColors({ color, page = "show" }: { color: Color; page?: "show" | "shows" }) {
  const { ground, curve } = pageColorsOf(color, page);
  return <style>{`:root{--page-ground:${ground};--page-curve:${curve}}`}</style>;
}
