"use client";

import Icon from "@/components/shell/Icon";
import Menu from "@/components/shell/Menu";

// The dots that lead to dropping a show: out of the way, and never by a slip.
export default function DropMenu({ title, onDrop }: { title: string; onDrop: () => void }) {
  return (
    <Menu label={`More for ${title}`} className="icon-btn more" button={<Icon name="dots" />} width={250} height={78}>
      <button type="button" data-drop className="item with-icon" onClick={onDrop}>
        <Icon name="stop" />
        <span>
          Drop this show
          <span className="dim">Keeps your place.</span>
        </span>
      </button>
    </Menu>
  );
}
