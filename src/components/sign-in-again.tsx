"use client";
import { useState } from "react";
import { codeLimitMessage } from "../shared";
import { authClient } from "./client";
import { ActionButton } from "./action-button";
import { useActionError } from "./action-error";
import { Confirmation } from "./confirmation";

// Confirms it's the member with a new sign-in by an emailed code, for what
// the server allows only within ten minutes of a sign-in: deleting the
// account and making an API key. It offers the code, then takes it, and a
// successful sign-in replaces this browser's session with a fresh one before
// `onConfirmed`. While the page is not `available`, such as after a failed
// read, its actions, but not Cancel, wait.
export function SignInAgain({
  email,
  available,
  onConfirmed,
  onCancel,
}: {
  email: string;
  available: boolean;
  onConfirmed: () => void;
  onCancel: () => void;
}) {
  const [step, setStep] = useState<"verify" | "code">("verify");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const failure = useActionError();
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
