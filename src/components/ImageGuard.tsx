"use client";

import { useEffect } from "react";

export function ImageGuard() {
  useEffect(() => {
    const blockOnImage = (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (target && target.tagName === "IMG") {
        e.preventDefault();
      }
    };
    document.addEventListener("contextmenu", blockOnImage);
    document.addEventListener("dragstart", blockOnImage);
    return () => {
      document.removeEventListener("contextmenu", blockOnImage);
      document.removeEventListener("dragstart", blockOnImage);
    };
  }, []);

  return null;
}
