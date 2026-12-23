"use client";
import { useState } from "react";

const scrollIntoView = (element: HTMLElement | null) =>
  element?.scrollIntoView({ block: "nearest" });

// A failed action's message shows beside the controls that started it. Each
// group of controls owns one message: refreshes keep it, and the group's next
// action replaces it. An error's optional `details` line follows the message
// for copying. With `reveal`, for controls that can sit far from their
// message, a new one scrolls into view.
export function useActionError({ reveal = false } = {}) {
  const [failure, setFailure] = useState<{
    message: string;
    details?: string;
  } | null>(null);
  return {
    // Resolves whether the action succeeded.
    async run(action: () => Promise<unknown>) {
      setFailure(null);
      try {
        await action();
        return true;
      } catch (error) {
        const { message, details } = error as Error & { details?: string };
        setFailure({ message, details });
        return false;
      }
    },
    clear: () => setFailure(null),
    alert: failure && (
      <div
        ref={reveal ? scrollIntoView : undefined}
        className="error action-error"
      >
        {failure.message}
        {failure.details && (
          <small className="action-error-details"> {failure.details}</small>
        )}
      </div>
    ),
  };
}
