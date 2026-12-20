"use client";
import { useEffect, useRef, useState } from "react";
import { useInteractive } from "./client";
import { ActionButton } from "./action-button";
import { ConfirmAction } from "./confirmation";
import { SignInAgain } from "./sign-in-again";

// Account deletion (docs/data-and-access.md#account-deletion). The member
// first confirms it's them by signing in again with an emailed code, since
// the server deletes only from a sign-in in the last ten minutes, and then
// confirms the deletion itself. A failed read keeps the step; its actions,
// but not Cancel, wait until the account is `available` again.
export function AccountDeletion({
  email,
  available,
  deleteAccount,
}: {
  email: string;
  available: boolean;
  // Deletes the account and opens sign-in with the result.
  deleteAccount: () => Promise<void>;
}) {
  const interactive = useInteractive();
  const [step, setStep] = useState<"closed" | "verify" | "confirm">("closed");
  const start = useRef<HTMLButtonElement>(null);
  // Cancel returns focus to Delete account.
  const restoreFocus = useRef(false);
  useEffect(() => {
    if (step !== "closed" || !restoreFocus.current) return;
    restoreFocus.current = false;
    start.current?.focus();
  }, [step]);
  function cancel() {
    restoreFocus.current = true;
    setStep("closed");
  }
  return (
    <section className="settings-card" aria-labelledby="delete-account-heading">
      <h2 id="delete-account-heading">Delete account</h2>
      <p>
        Deleting your account erases your profile, photo, friendships,
        invitations, recommendations, watch statuses, reviews, top 10,
        reactions, and notifications right away. Your posts, reviews, and
        comments about titles are removed with their conversations. A comment of
        yours in someone else&rsquo;s conversation that has replies becomes
        &ldquo;Comment removed&rdquo; so the replies remain. This can&rsquo;t be
        undone.
      </p>
      {step === "closed" && (
        <ActionButton
          ref={start}
          className="danger"
          disabled={!interactive}
          unavailable={!available}
          onClick={() => setStep("verify")}
        >
          Delete account
        </ActionButton>
      )}
      {step === "verify" && (
        <SignInAgain
          email={email}
          available={available}
          onConfirmed={() => setStep("confirm")}
          onCancel={cancel}
        />
      )}
      {step === "confirm" && (
        <ConfirmAction
          message="Delete your Screenr account permanently? This can’t be undone."
          action="Delete account"
          unavailable={!available}
          run={deleteAccount}
          // Sign-in replaces the page; the action stays pending until then.
          onDone={() => {}}
          onCancel={cancel}
        />
      )}
    </section>
  );
}
