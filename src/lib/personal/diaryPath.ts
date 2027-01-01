import type { Day } from "./days";

// The Diary, opened where an entry with this date is.
export const diaryPath = (finishedOn: Day | null) => (finishedOn === null ? "/diary" : `/diary?month=${finishedOn.slice(0, 7)}`);
