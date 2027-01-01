"use client";

import { useOptimistic } from "react";
import DropMenu from "@/components/personal/DropMenu";
import { useDrop } from "@/components/personal/useDrop";
import Icon, { type IconName } from "@/components/shell/Icon";
import type { Status } from "@/lib/personal/progress";

const SHOWN: Record<Status, { name: string; icon: IconName }> = {
  WATCHING: { name: "Watching", icon: "play" },
  DROPPED: { name: "Dropped", icon: "stop" },
  FINISHED: { name: "Finished", icon: "check" },
};

// Where someone stands with the show a page is about, and how to drop or resume it. It's
// a line of its own, apart from the buttons for what people do most.
export default function ShowStatus({ show, status }: { show: { id: number; title: string }; status: Status }) {
  const [shown, setShown] = useOptimistic(status);
  const drop = useDrop();
  const { name, icon } = SHOWN[shown];
  return (
    <div className="standing" data-standing={shown}>
      <span><Icon name={icon} filled={shown !== "FINISHED"} />{name}</span>
      {shown === "WATCHING" && <DropMenu title={show.title} onDrop={() => drop(show, true, { now: () => setShown("DROPPED"), takeFocus: true })} />}
      {shown === "DROPPED" && (
        <button type="button" data-resume aria-label={`Resume ${show.title}`} className="btn" onClick={() => drop(show, false, { now: () => setShown("WATCHING"), takeFocus: true })}>
          <Icon name="play" filled />
          Resume
        </button>
      )}
    </div>
  );
}
