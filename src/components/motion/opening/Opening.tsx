"use client";

import { useEffect } from "react";
import { TelevoreLetters } from "@/components/brand/TelevoreLogo";
import { playOpening } from "./play";

// What covers the page during the opening. Hidden, unless the script in early.ts or
// playOpening shows it. The film's canvas is added to .film.
export default function Opening() {
  useEffect(() => {
    if (window.televoreOpening) void playOpening(window.televoreOpening);
  }, []);
  return (
    <div className="opening" role="region" aria-label="Opening animation">
      <div className="film" />
      <p>
        <TelevoreLetters />
      </p>
      <button type="button">Skip</button>
    </div>
  );
}
