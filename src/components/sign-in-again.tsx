"use client";
import { useEffect, useId, useRef, useState } from "react";
import { codeLimitMessage } from "../shared";
import { authClient } from "./client";
import { ActionButton } from "./action-button";
import { useActionError } from "./action-error";
import { Confirmation } from "./confirmation";

// A Google sign-in leaves for Google's page, so the page it returns to can't
// call `onConfirmed`. Before leaving, it notes what to resume, for which
// member, in this tab's session storage, and that page takes the note with
// resumeAfterSignIn. Only this tab's own press leaves a note, so no link can
// resume anything, and a note lasts the ten minutes that Better Auth keeps
// the sign-in's state.
const noteName = "screenr-sign-in-again";
const noteLifetime = 10 * 60 * 1000;
type Note = { resume: string; userId: string; at: number };

// Whether this tab just returned from a Google sign-in that SignInAgain
// started for `resume` as `userId`. It takes the note either way.
export function resumeAfterSignIn(resume: string, userId: string) {
  try {
    const note: Partial<Note> | null = JSON.parse(
      sessionStorage.getItem(noteName) ?? "null",
    );
    sessionStorage.removeItem(noteName);
    return (
      note?.resume === resume &&
      note.userId === userId &&
      Date.now() - (note.at ?? 0) < noteLifetime
    );
  } catch {
    return false;
  }
}
function forgetNote() {
  try {
    sessionStorage.removeItem(noteName);
  } catch {}
}

// Confirms it's the member with a new sign-in, for what the server allows
// only within ten minutes of a sign-in: deleting the account and making an
// API key. It emails a code, then takes it, and a successful sign-in
// replaces this browser's session with a fresh one before `onConfirmed`.
// With `google`, for a member who has Google connected, it also offers
// Google, whose sign-in returns to `google.returnTo` with a fresh session,
// where resumeAfterSignIn(`google.resume`) continues. While the page is not
// `available`, such as after a failed read, its actions, but not Cancel,
// wait.
export function SignInAgain({
  email,
  google,
  available,
  onConfirmed,
  onCancel,
}: {
  email: string;
  google?: { userId: string; resume: string; returnTo: string } | null;
  available: boolean;
  onConfirmed: () => void;
  onCancel: () => void;
}) {
  const [step, setStep] = useState<"verify" | "code">("verify");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const failure = useActionError();
  const question = useId();
  const cancelButton = useRef<HTMLButtonElement>(null);
  // As in Confirmation, Cancel takes focus when the choice opens, so an
  // accidental Enter changes nothing. `google` is a new object each render,
  // so a refresh must not move focus again.
  const offersGoogle = !!google;
  useEffect(() => {
    if (offersGoogle) cancelButton.current?.focus();
  }, [offersGoogle]);
  async function continueWithGoogle() {
    if (!google) return;
    setBusy(true);
    const started = await failure.run(async () => {
      // Without storage, the member presses again after Google's sign-in.
      try {
        sessionStorage.setItem(
          noteName,
          JSON.stringify({
            resume: google.resume,
            userId: google.userId,
            at: Date.now(),
          } satisfies Note),
        );
      } catch {}
      const result = await authClient.signIn.social({
        provider: "google",
        callbackURL: google.returnTo,
        errorCallbackURL: google.returnTo,
        loginHint: email,
        disableRedirect: true,
      });
      if (result.error)
        throw new Error(
          result.error.message || "Google sign-in failed. Please try again.",
        );
      if (!result.data?.url)
        throw new Error("Google sign-in did not start. Please try again.");
      window.location.assign(result.data.url);
    });
    // A started sign-in stays busy while Google's page loads.
    if (!started) {
      forgetNote();
      setBusy(false);
    }
  }
  async function sendCode() {
    setBusy(true);
    const sent = await failure.run(async () => {
      const result = await authClient.emailOtp.sendVerificationOtp({
        email,
        type: "sign-in",
      });
      if (result.error)
        throw new Error(
          // Better Auth's per-IP limit has a generic message.
          result.error.status === 429
            ? codeLimitMessage
            : (result.error.message ?? "Could not send a code."),
        );
    });
    setBusy(false);
    if (sent) setStep("code");
  }
  async function confirmCode(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !available) return;
    setBusy(true);
    const confirmed = await failure.run(async () => {
      const result = await authClient.signIn.emailOtp({
        email,
        otp: code.trim(),
      });
      if (result.error)
        throw new Error(result.error.message ?? "Could not confirm the code.");
    });
    setBusy(false);
    if (confirmed) onConfirmed();
  }
  if (step === "verify" && google)
    return (
      <div className="confirmation" role="group" aria-labelledby={question}>
        <p id={question}>
          {`First, confirm it’s you with Google, or we’ll email a sign-in code to ${email}.`}
        </p>
        <div className="confirmation-actions">
          <ActionButton
            type="button"
            className="primary"
            unavailable={busy || !available}
            onClick={() => void continueWithGoogle()}
          >
            Continue with Google
          </ActionButton>
          <ActionButton
            type="button"
            className="secondary"
            unavailable={busy || !available}
            onClick={() => void sendCode()}
          >
            Email me a code
          </ActionButton>
          <ActionButton
            type="button"
            className="secondary"
            ref={cancelButton}
            unavailable={busy}
            onClick={onCancel}
          >
            Cancel
          </ActionButton>
        </div>
        {failure.alert}
      </div>
    );
  if (step === "verify")
    return (
      <Confirmation
        message={`First, confirm it’s you. We’ll email a sign-in code to ${email}.`}
        action="Email me a code"
        busy={busy}
        unavailable={!available}
        onConfirm={() => void sendCode()}
        onCancel={onCancel}
      >
        {failure.alert}
      </Confirmation>
    );
  return (
    <form className="confirmation" onSubmit={confirmCode}>
      <p>
        Enter the sign-in code we emailed to {email}. It expires in 10 minutes.
      </p>
      <label>
        Sign-in code
        <input
          autoFocus
          required
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          value={code}
          readOnly={busy}
          onChange={(event) => setCode(event.target.value)}
        />
      </label>
      <div className="confirmation-actions">
        <ActionButton className="primary" unavailable={busy || !available}>
          Confirm code
        </ActionButton>
        <ActionButton
          type="button"
          className="secondary"
          unavailable={busy}
          onClick={onCancel}
        >
          Cancel
        </ActionButton>
      </div>
      {failure.alert}
    </form>
  );
}
