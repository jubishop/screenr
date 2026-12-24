"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { ActionInput } from "../server/actions";
import type { ScreenData } from "../server/screens";
import type { Person } from "../shared";
import { authClient, forgetResults, signOut, useInteractive } from "./client";
import { useActionError } from "./action-error";
import { ActionButton } from "./action-button";
import { AccountProfileEditor } from "./account-profile-editor";
import { PhotoEditor, type PhotoChange } from "./photo-editor";
import { StreamingServicesEditor } from "./streaming-services-editor";
import { ActivityEmailSetting } from "./activity-email-setting";
import { AccountDeletion } from "./account-deletion";
import { ApiKeySetting } from "./api-key-setting";
import { DataCredits } from "./data-credits";
export function AccountView({
  data,
  user,
  initialGoogleError,
  saveProfile,
  savePhoto,
  saveServices,
  deleteAccount,
  refresh,
}: {
  data: Extract<ScreenData, { kind: "account" }> | null;
  user: Person;
  initialGoogleError: string;
  saveProfile: (name: string, username: string) => Promise<void>;
  savePhoto: (change: PhotoChange) => Promise<void>;
  saveServices: (change: ActionInput<"streaming-services">) => Promise<void>;
  deleteAccount: () => Promise<void>;
  refresh: () => Promise<void>;
}) {
  const interactive = useInteractive();
  const [googleError, setGoogleError] = useState(initialGoogleError);
  useEffect(() => forgetResults("error"), []);
  const [connectingGoogle, setConnectingGoogle] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const signOutFailure = useActionError();
  // A failed read clears `data`. Sign-in methods, the API key, and Delete
  // account keep the last account, so a step in progress, such as an emailed
  // deletion code or a new key, survives; their actions wait for the next
  // read.
  const [account, setAccount] = useState(data);
  if (data && data !== account) setAccount(data);
  const waiting = !data;
  return (
    <>
      <div className="page-heading">
        <h1 className="page-title">Account</h1>
      </div>
      <AccountProfileEditor user={user} save={saveProfile} />
      <section className="settings-card" aria-labelledby="photo-heading">
        <h2 id="photo-heading">Profile photo</h2>
        <PhotoEditor
          person={user}
          google={data?.googleConnected ?? false}
          save={savePhoto}
        />
      </section>
      <ActivityEmailSetting
        enabled={data?.activityEmail ?? null}
        refresh={refresh}
      />
      <StreamingServicesEditor
        services={data?.services ?? []}
        serviceIds={data?.serviceIds ?? null}
        countFreeServices={data?.countFreeServices ?? null}
        save={saveServices}
      />
      {account && (
        <section className="settings-card" aria-labelledby="sign-in-heading">
          <h2 id="sign-in-heading">Sign-in methods</h2>
          <p>
            Keep the same profile and friendships when you change sign-in
            methods.
          </p>
          <p>
            Email codes sign you in to this same account. Use the email address
            you joined with.
          </p>
          {googleError && <p className="error">{googleError}</p>}
          {account.googleConnected ? (
            <p>Google connected.</p>
          ) : account.googleEnabled ? (
            <>
              <p>
                Connect Google to add another way to sign in. Choose the Google
                account with the same email address.
              </p>
              <ActionButton
                className="secondary"
                disabled={!interactive}
                unavailable={signingOut || connectingGoogle || waiting}
                onClick={async () => {
                  setConnectingGoogle(true);
                  setGoogleError("");
                  try {
                    const result = await authClient.linkSocial({
                      provider: "google",
                      callbackURL: "/account",
                      errorCallbackURL: "/account",
                      disableRedirect: true,
                    });
                    if (result.error)
                      throw new Error(
                        result.error.message ??
                          "Google could not be connected. Please try again.",
                      );
                    if (!result.data?.url)
                      throw new Error(
                        "Google sign-in did not start. Please try again.",
                      );
                    window.location.assign(result.data.url);
                  } catch (error) {
                    setGoogleError((error as Error).message);
                    setConnectingGoogle(false);
                  }
                }}
              >
                {connectingGoogle ? "Connecting…" : "Connect Google"}
              </ActionButton>
            </>
          ) : (
            <p className="muted">Google sign-in is not configured yet.</p>
          )}
          <hr />
          <ActionButton
            className="text-button"
            disabled={!interactive}
            unavailable={signingOut || connectingGoogle || waiting}
            onClick={async () => {
              setSigningOut(true);
              // A successful sign-out stays busy while the sign-in page
              // loads.
              if (!(await signOutFailure.run(signOut))) setSigningOut(false);
            }}
          >
            Sign out
          </ActionButton>
          {signOutFailure.alert}
        </section>
      )}
      {account && (
        <ApiKeySetting
          apiKey={account.apiKey}
          userId={user.user_id}
          email={account.email}
          google={account.googleEnabled && account.googleConnected}
          available={!waiting}
          refresh={refresh}
          // A Google sign-in for a new key brings any failure here, where
          // the key's card reports it, not as a failed connection.
          onResume={() => setGoogleError("")}
        />
      )}
      <section className="settings-card" aria-labelledby="about-heading">
        <h2 id="about-heading">About</h2>
        <p className="about-links">
          <Link href="/privacy">Privacy policy</Link>
          <Link href="/terms">Terms of Use</Link>
          <Link href="/support">Support</Link>
          <Link href="/credits">Catalog credits</Link>
        </p>
        <p className="small muted">
          <DataCredits />
        </p>
      </section>
      {account && (
        <AccountDeletion
          email={account.email}
          available={!waiting}
          deleteAccount={deleteAccount}
        />
      )}
    </>
  );
}
