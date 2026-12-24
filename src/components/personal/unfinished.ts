// An unfinished form, kept until this tab leaves the site, in case the page
// takes the form away: for example if the database is briefly unavailable, or
// the session ends. `of` says whose it is, and where. Never sent anywhere.
let unfinished: { of: string; form: unknown } | null = null;

export const remember = <T>(of: string, form: T) => void (unfinished = { of, form });
export const recall = <T>(of: string) => (unfinished?.of === of ? (unfinished.form as T) : null);
export const forget = () => void (unfinished = null);
