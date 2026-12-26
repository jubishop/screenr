"use client";
import { useState } from "react";

// Copies the link to one of Screenr's pages for a menu's action, which waits
// while one copies. `message` says how it went.
export function useCopyLink() {
  const [copying, setCopying] = useState(false);
  const [message, setMessage] = useState("");
  async function copy(path: string) {
    if (copying) return;
    setCopying(true);
    setMessage("");
    try {
      await navigator.clipboard.writeText(
        new URL(path, window.location.origin).href,
      );
      setMessage("Link copied.");
    } catch {
      setMessage("Could not copy the link. Please try again.");
    } finally {
      setCopying(false);
    }
  }
  return { copy, copying, message };
}
