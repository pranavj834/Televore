import { useToast } from "@/components/shell/Toaster";
import { setDroppedAction } from "@/lib/personal/actions";
import type { WasDropped } from "@/lib/personal/changes";
import { useChange } from "./useChange";

// Drops a show, or takes it up again, with a way to take that back. `now` shows it at
// once; `takeFocus` is for when what was clicked is gone then.
export function useDrop() {
  const toast = useToast();
  const change = useChange();

  return ({ id: showId, title }: { id: number; title: string }, dropped: boolean, { now, takeFocus }: { now?: () => void; takeFocus?: boolean } = {}) => {
    const undo = (was: WasDropped) => void change(`drop ${showId}`, () => setDroppedAction({ showId, was }), { again: () => undo(was) });
    change(`drop ${showId}`, () => setDroppedAction({ showId, dropped }), {
      now,
      done: ({ was }) => toast({ text: dropped ? `${title} dropped. It’s in your Library.` : `You’re watching ${title} again.`, action: { label: "Undo", run: () => undo(was) }, takeFocus }),
    });
  };
}
