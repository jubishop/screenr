"use client";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  codeLimitMessage,
  displayNameLimit,
  invitationChangedCode,
  usernameLimit,
  usernamePattern,
} from "../shared";
import { loginPath, setupPath } from "../member-routes";
import {
  ApiError,
  authClient,
  api,
  forgetResults,
  signOut,
  useInteractive,
} from "./client";
import { ActionButton } from "./action-button";
import { PhotoEditor, sendPhoto } from "./photo-editor";

// `next` is the validated member path to return to after sign-in.
export function SignIn({
  invited,
  googleEnabled,
  initialError,
  notice = "",
  next,
}: {
  invited: boolean;
  googleEnabled: boolean;
  initialError: string;
  // A result to report on arrival, such as a deleted account.
  notice?: string;
  next?: string;
}) {
  const interactive = useInteractive();
  const [email, setEmail] = useState(""),
    [code, setCode] = useState(""),
    [sent, setSent] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(initialError);
  useEffect(() => forgetResults("error", "invitation", "deleted"), []);
  async function submit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = sent
        ? await authClient.signIn.emailOtp({ email, otp: code })
        : await authClient.emailOtp.sendVerificationOtp({
            email,
            type: "sign-in",
          });
      if (result.error)
        throw new Error(
          // Better Auth's per-IP limit has a generic message.
          !sent && result.error.status === 429
            ? codeLimitMessage
            : (result.error.message ?? "Could not sign in."),
        );
      // The form stays busy while the next page loads, so a second press
      // can't send the used code again.
      if (sent) return window.location.assign(setupPath(next));
      setSent(true);
    } catch (error) {
      setError((error as Error).message);
    }
    setBusy(false);
  }
  return (
    <main className="auth-page">
      <a className="brand" href="/">
        screenr<span>●</span>
      </a>
      <section className="auth-card">
        <p className="eyebrow">BETTER WITH FRIENDS</p>
        <h1>
          Your next great watch
          <br />
          starts with a friend.
        </h1>
        <p className="muted">
          {invited
            ? "You’re invited. Sign in to find your people and something worth watching. Screenr is for people 18 or older."
            : "Welcome back. Sign in to your circle. New members need an invitation."}
        </p>
        {notice && <p>{notice}</p>}
        {googleEnabled && (
          <ActionButton
            className="secondary wide"
            disabled={!interactive}
            unavailable={busy}
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                const result = await authClient.signIn.social({
                  provider: "google",
                  callbackURL: setupPath(next),
                  errorCallbackURL: loginPath(next),
                  disableRedirect: true,
                });
                if (result.error)
                  throw new Error(
                    result.error.message ||
                      "Google sign-in failed. Please try again.",
                  );
                if (!result.data?.url)
                  throw new Error(
                    "Google sign-in did not start. Please try again.",
                  );
                window.location.assign(result.data.url);
              } catch (error) {
                setError((error as Error).message);
                setBusy(false);
              }
            }}
          >
            Continue with Google
          </ActionButton>
        )}
        {googleEnabled && <div className="divider">or use an email code</div>}
        <form onSubmit={submit}>
          <label>
            Email address
            <input
              type="email"
              autoComplete="email"
              required
              maxLength={254}
              value={email}
              disabled={sent || !interactive}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          {sent && (
            <label>
              Sign-in code
              <input
                disabled={!interactive}
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
                autoFocus
              />
            </label>
          )}
          {error && <p className="error">{error}</p>}
          <ActionButton
            className="primary wide"
            disabled={!interactive}
            unavailable={busy}
          >
            {busy ? "One moment…" : sent ? "Sign in" : "Send sign-in code"}
          </ActionButton>
          {sent && (
            <button
              type="button"
              className="text-button"
              onClick={() => {
                setSent(false);
                setCode("");
              }}
            >
              Use another email or request a new code
            </button>
          )}
        </form>
        <p className="small muted">
          No password to remember. Your conversations stay within your circle.
        </p>
      </section>
      <p className="small muted auth-links">
        <a href="/privacy">Privacy policy</a>
        <a href="/terms">Terms of Use</a>
        <a href="/support">Support</a>
        <a href="/credits">Catalog credits</a>
      </p>
    </main>
  );
}

// Sign out from setup or the terms agreement. A successful sign-out stays
// busy while the sign-in page loads.
function SetupSignOut({
  busy,
  setBusy,
  setError,
}: {
  busy: boolean;
  setBusy: (busy: boolean) => void;
  setError: (error: string) => void;
}) {
  const interactive = useInteractive();
  return (
    <ActionButton
      disabled={!interactive}
      unavailable={busy}
      className="text-button"
      onClick={async () => {
        setBusy(true);
        setError("");
        try {
          await signOut();
        } catch (error) {
          setError((error as Error).message);
          setBusy(false);
        }
      }}
    >
      Sign out
    </ActionButton>
  );
}

// The terms agreement, which every member gives once before anything else,
// so a new member before setup (docs/data-and-access.md#terms-agreement): one
// checkbox confirming they're 18 or older and agree to the terms, and
// Continue, which waits for it. Signing out is the only other way on.
export function TermsAgreement({ next }: { next?: string }) {
  const interactive = useInteractive();
  const [agreed, setAgreed] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function submit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("agree-terms", {});
      // The form stays busy while setup or the requested page loads.
      return window.location.assign(setupPath(next));
    } catch (error) {
      setError((error as Error).message);
    }
    setBusy(false);
  }
  return (
    <main className="auth-page">
      <a className="brand" href="/">
        screenr<span>●</span>
      </a>
      <section className="auth-card">
        <p className="eyebrow">BEFORE YOU CONTINUE</p>
        <h1>Screenr is for adults</h1>
        <p className="muted terms-links">
          Screenr is for people 18 or older, with zero tolerance for
          objectionable content and abusive members. Read the{" "}
          <a href="/terms">Terms of Use</a> and the{" "}
          <a href="/privacy">Privacy policy</a>, then agree to continue.
        </p>
        <form onSubmit={submit}>
          <label className="terms-agreement">
            <input
              type="checkbox"
              required
              checked={agreed}
              disabled={!interactive}
              onChange={(e) => setAgreed(e.target.checked)}
            />
            I’m 18 or older, and I agree to the Terms of Use.
          </label>
          {error && <p className="error">{error}</p>}
          <ActionButton
            className="primary wide"
            disabled={!interactive || !agreed}
            unavailable={busy}
          >
            {busy ? "One moment…" : "Continue"}
          </ActionButton>
        </form>
        <SetupSignOut busy={busy} setBusy={setBusy} setError={setError} />
      </section>
    </main>
  );
}

export function Setup({
  userId,
  email,
  name,
  verified,
  next,
  photo: initialPhoto,
  google,
  inviter,
}: {
  userId: string;
  email: string;
  name: string;
  verified: boolean;
  next?: string;
  photo: string | null;
  google: boolean;
  // The member whose invitation setup would use, named so that a link
  // another site opened in its place shows.
  inviter: { username: string; displayName: string } | null;
}) {
  const interactive = useInteractive();
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [photo, setPhoto] = useState(initialPhoto);
  const [displayName, setName] = useState(name),
    [username, setUsername] = useState(""),
    [code, setCode] = useState(""),
    [sent, setSent] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function submit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (!verified) {
        const result = sent
          ? await authClient.emailOtp.verifyEmail({ email, otp: code })
          : await authClient.emailOtp.sendVerificationOtp({
              email,
              type: "email-verification",
            });
        if (result.error) throw new Error(result.error.message);
        // The form stays busy while the next page loads, so a second press
        // can't send the used code or the finished setup again.
        if (sent) return window.location.reload();
        setSent(true);
      } else {
        await api("setup", {
          name: displayName,
          username,
          inviter: inviter?.username ?? null,
        });
        return window.location.assign(next ?? "/");
      }
    } catch (error) {
      setError((error as Error).message);
      // Another /join link replaced the invitation after this page named its
      // inviter. Reading the page again names the current one and keeps
      // what the person typed.
      if (error instanceof ApiError && error.code === invitationChangedCode)
        startRefresh(() => router.refresh());
    }
    setBusy(false);
  }
  return (
    <main className="auth-page">
      <a className="brand" href="/">
        screenr<span>●</span>
      </a>
      <section className="auth-card">
        <p className="eyebrow">MAKE YOURSELF AT HOME</p>
        <h1>
          {verified ? "What should friends call you?" : "Verify your email"}
        </h1>
        <p className="muted">
          {!verified
            ? `Confirm ownership of ${email} to finish joining.`
            : inviter
              ? `Two details, and you’re in. Your invitation is from ${inviter.displayName} (@${inviter.username}), and joining automatically makes you friends with them.`
              : "Two details, and you’re in. Joining through a member’s invitation automatically makes you friends with them."}
        </p>
        <form onSubmit={submit}>
          {verified ? (
            <>
              <label>
                Display name
                <input
                  disabled={!interactive}
                  required
                  maxLength={displayNameLimit}
                  autoComplete="name"
                  value={displayName}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <label>
                Username
                <input
                  disabled={!interactive}
                  required
                  pattern={usernamePattern}
                  maxLength={usernameLimit}
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                />
              </label>
              <p className="small muted">
                3–24 letters, numbers, or underscores.
              </p>
              <fieldset className="setup-photo">
                <legend>Profile photo (optional)</legend>
                <PhotoEditor
                  person={{ user_id: userId, display_name: displayName, photo }}
                  google={google}
                  save={async (change) =>
                    setPhoto((await sendPhoto(change)).photo)
                  }
                />
              </fieldset>
            </>
          ) : (
            sent && (
              <label>
                Email code
                <input
                  disabled={!interactive}
                  required
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
              </label>
            )
          )}
          {error && <p className="error">{error}</p>}
          <ActionButton
            className="primary wide"
            disabled={!interactive}
            unavailable={busy || refreshing}
          >
            {busy || refreshing
              ? "One moment…"
              : verified
                ? "Join Screenr"
                : sent
                  ? "Verify email"
                  : "Send verification code"}
          </ActionButton>
        </form>
        <SetupSignOut busy={busy} setBusy={setBusy} setError={setError} />
      </section>
    </main>
  );
}
