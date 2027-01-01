// The addresses of artwork that may have to be enlarged first. Next.js only makes
// pictures smaller, so a small one would be stretched by the browser, which looks
// soft. /api/artwork enlarges it with care, and Next.js takes it from there.

const ORIGINAL = "https://static.tvmaze.com/uploads/images/original_untouched/";

// For a picture that is small, or whose size isn't known: one that is large enough
// comes back as it is.
export function enlarged(url: string): string;
export function enlarged(url: string | null): string | null;
export function enlarged(url: string | null): string | null {
  const path = url?.startsWith(ORIGINAL) ? url.slice(ORIGINAL.length) : "";
  return /^\d+\/\d+\.jpg$/.test(path) ? `/api/artwork/${path}` : url;
}

// The picture that such an address stands for. Null for anything else, so that
// nobody can have the server fetch other things.
export const originalOf = (folder: string, file: string) =>
  /^\d{1,9}$/.test(folder) && /^\d{1,9}\.jpg$/.test(file) ? `${ORIGINAL}${folder}/${file}` : null;
