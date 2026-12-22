"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { ApiKey } from "../server/api-keys";
import { signInAgainCode } from "../shared";
import { ActionButton } from "./action-button";
import { useActionError } from "./action-error";
import { api, ApiError, dateLabel, useInteractive } from "./client";
import { ConfirmAction, Confirmation } from "./confirmation";
import { SignInAgain, resumeAfterSignIn } from "./sign-in-again";

const shownDate: Intl.DateTimeFormatOptions = {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
};

// The member's personal API key for the member API
// (docs/data-and-access.md#api-keys), with links to the API documentation at
// /docs/api and the guide for AI agents that recommend titles. Generate and
// Rotate make a new key, which shows once, with a copy control. The server
// makes one only from a sign-in in the last ten minutes, so an older session
// first signs in again, with Google when the account has it connected or an
// emailed code, and then makes the key. Google's sign-in returns to a new
// Account page, which makes the key there and calls `onResume`. Revoke ends
// the key. A failed read keeps the step; its actions, but not Cancel, wait
// until the account is `available` again.
export function ApiKeySetting({
  apiKey,
  userId,
  email,
  google,
  available,
  refresh,
  onResume,
}: {
  apiKey: ApiKey | null;
  userId: string;
  email: string;
  // Whether the member can sign in with Google.
  google: boolean;
  available: boolean;
  refresh: () => Promise<void>;
  onResume: () => void;
}) {
  const interactive = useInteractive();
  const [step, setStep] = useState<
    "closed" | "rotate" | "revoke" | "verify" | "created"
  >("closed");
  const [created, setCreated] = useState("");
  const [busy, setBusy] = useState(false);
  const failure = useActionError();

  // `afterGoogle` makes the key on return from Google's sign-in, which
  // didn't confirm the member when the server still asks for one.
  async function generate(afterGoogle = false) {
    setBusy(true);
    let signInAgain = false;
    let key = "";
    await failure.run(async () => {
      try {
        key = (await api("api-key", {})).key;
      } catch (error) {
        if (!(error instanceof ApiError && error.code === signInAgainCode))
          throw error;
        if (afterGoogle)
          throw new Error("Google didn’t confirm it’s you. Please try again.");
        signInAgain = true;
      }
    });
    setBusy(false);
    if (signInAgain) setStep("verify");
    else if (key) {
      setCreated(key);
      setStep("created");
      await refresh();
    }
  }
  function cancel() {
    failure.clear();
    setStep("closed");
  }
  // The note is taken once, so the key is made once.
  useEffect(() => {
    if (!resumeAfterSignIn("api-key", userId)) return;
    onResume();
    void generate(true);
    // Only the page's first render can follow Google's sign-in.
  }, []);

  return (
    <section className="settings-card" aria-labelledby="api-key-heading">
      <h2 id="api-key-heading">API key</h2>
      <p>
        Use a personal API key to read and change your Screenr data from your
        own scripts and tools. It can do anything you can in Screenr except
        manage your account. Keep it secret, like a password.
      </p>
      <p>
        <Link href="/docs/api">API documentation</Link>
        {" · "}
        <Link href="/docs/recommendations">Recommendations guide</Link>
      </p>
      {apiKey && step !== "created" && (
        <dl className="api-key-details">
          <div>
            <dt>Key</dt>
            <dd>
              <code>{apiKey.start}…</code>
            </dd>
          </div>
          <div>
            <dt>Created</dt>
            <dd>
              <time dateTime={apiKey.createdAt}>
                {dateLabel(apiKey.createdAt, interactive, shownDate)}
              </time>
            </dd>
          </div>
          <div>
            <dt>Last used</dt>
            <dd>
              {apiKey.lastUsedAt ? (
                <time dateTime={apiKey.lastUsedAt}>
                  {dateLabel(apiKey.lastUsedAt, interactive, shownDate)}
                </time>
              ) : (
                "Never"
              )}
            </dd>
          </div>
        </dl>
      )}
      {step === "closed" && (
        <>
          <div className="api-key-actions">
            {apiKey ? (
              <>
                <ActionButton
                  className="secondary"
                  disabled={!interactive}
                  unavailable={busy || !available}
                  onClick={() => setStep("rotate")}
                >
                  {busy ? "Rotating…" : "Rotate key"}
                </ActionButton>
                <ActionButton
                  className="danger"
                  disabled={!interactive}
                  unavailable={busy || !available}
                  onClick={() => setStep("revoke")}
                >
                  Revoke key
                </ActionButton>
              </>
            ) : (
              <ActionButton
                className="primary"
                disabled={!interactive}
                unavailable={busy || !available}
                onClick={() => void generate()}
              >
                {busy ? "Generating…" : "Generate API key"}
              </ActionButton>
            )}
          </div>
          {failure.alert}
        </>
      )}
      {step === "rotate" && (
        <Confirmation
          message="Rotate your API key? The current key stops working right away."
          action="Rotate key"
          busy={busy}
          unavailable={!available}
          onConfirm={() => void generate()}
          onCancel={cancel}
        >
          {failure.alert}
        </Confirmation>
      )}
      {step === "revoke" && (
        <ConfirmAction
          message="Revoke your API key? Scripts that use it stop working right away."
          action="Revoke key"
          unavailable={!available}
          run={async () => {
            await api("revoke-api-key", {});
            await refresh();
          }}
          onDone={() => setStep("closed")}
          onCancel={cancel}
        />
      )}
      {step === "verify" && (
        <SignInAgain
          email={email}
          google={
            google
              ? {
                  userId,
                  resume: "api-key",
                  returnTo: "/account#api-key-heading",
                }
              : null
          }
          available={available}
          onConfirmed={() => {
            // The key's answer, or its failure, shows in the card.
            setStep("closed");
            void generate();
          }}
          onCancel={cancel}
        />
      )}
      {step === "created" && (
        <NewKey
          value={created}
          onDone={() => {
            setCreated("");
            setStep("closed");
          }}
        />
      )}
    </section>
  );
}

// A new key, which shows only until Done.
function NewKey({ value, onDone }: { value: string; onDone: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState("");
  async function copy() {
    setMessage("");
    try {
      await navigator.clipboard.writeText(value);
      setMessage("Key copied.");
    } catch {
      input.current?.focus();
      input.current?.select();
      setMessage(
        "Could not copy automatically. Select the key and copy it manually.",
      );
    }
  }
  return (
    <div className="api-key-created">
      <p>Copy your new API key now. You won&rsquo;t be able to see it again.</p>
      <label>
        New API key
        <input
          ref={input}
          readOnly
          spellCheck={false}
          value={value}
          onFocus={(event) => event.currentTarget.select()}
        />
      </label>
      <div className="api-key-actions">
        <ActionButton
          type="button"
          className="secondary"
          unavailable={false}
          onClick={() => void copy()}
        >
          Copy key
        </ActionButton>
        <ActionButton
          type="button"
          className="primary"
          unavailable={false}
          onClick={onDone}
        >
          Done
        </ActionButton>
      </div>
      <p className="small action-status">{message}</p>
    </div>
  );
}
