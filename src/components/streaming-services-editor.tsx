"use client";
import { useRef, useState } from "react";
import type { ActionInput } from "../server/actions";
import { useInteractive } from "./client";
import { ActionButton } from "./action-button";

// The member's streaming services, saved together from the editor, and the
// Count free services switch, which saves on its own when flipped
// (docs/title-availability.md#viewing-access).
export function StreamingServicesEditor({
  services,
  serviceIds,
  countFreeServices,
  save,
}: {
  services: { id: string; name: string }[];
  serviceIds: string[] | null;
  countFreeServices: boolean | null;
  save: (change: ActionInput<"streaming-services">) => Promise<void>;
}) {
  const interactive = useInteractive();
  const [draft, setDraft] = useState<string[] | null>(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const restoreFocus = useRef(false);
  function close() {
    restoreFocus.current = true;
    setDraft(null);
    setError("");
  }
  const visible = services.filter((service) =>
    service.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <section
      id="streaming-services"
      className="settings-card streaming-settings"
      aria-labelledby="streaming-heading"
    >
      <h2 id="streaming-heading">Your streaming services</h2>
      <p>Choose the services you have.</p>
      {draft ? (
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            if (busy) return;
            setBusy(true);
            setError("");
            try {
              await save({ serviceIds: draft });
              close();
              setSaved(true);
            } catch (failure) {
              setError((failure as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            Find a service
            <input
              autoFocus
              type="search"
              value={query}
              readOnly={busy}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <p className="small muted">{draft.length} selected</p>
          <div className="service-options">
            {visible.map((service) => (
              <label key={service.id} className="service-option">
                <input
                  type="checkbox"
                  checked={draft.includes(service.id)}
                  disabled={busy}
                  onChange={(event) =>
                    setDraft(
                      event.target.checked
                        ? [...draft, service.id]
                        : draft.filter((id) => id !== service.id),
                    )
                  }
                />
                <span>{service.name}</span>
              </label>
            ))}
            {!visible.length && <p>No services match that name.</p>}
          </div>
          <div className="inline-actions">
            <ActionButton className="primary" unavailable={busy}>
              {busy ? "Saving…" : "Save services"}
            </ActionButton>
            <ActionButton
              type="button"
              className="secondary"
              unavailable={busy}
              onClick={close}
            >
              Cancel
            </ActionButton>
            <ActionButton
              type="button"
              className="text-button"
              unavailable={busy || !draft.length}
              onClick={() => setDraft([])}
            >
              Clear selections
            </ActionButton>
          </div>
          {error && <p className="error">{error}</p>}
        </form>
      ) : (
        <>
          <p>
            {serviceIds === null
              ? "Services could not be loaded."
              : serviceIds.length
                ? services
                    .filter((service) => serviceIds.includes(service.id))
                    .map((service) => service.name)
                    .join(", ")
                : "No services selected."}
          </p>
          <button
            className="secondary"
            disabled={!interactive || serviceIds === null}
            ref={(button) => {
              if (button && restoreFocus.current) {
                restoreFocus.current = false;
                button.focus();
              }
            }}
            onClick={() => {
              setDraft([...(serviceIds ?? [])]);
              setQuery("");
              setSaved(false);
              setError("");
            }}
          >
            Edit services
          </button>
        </>
      )}
      <p className="small">{saved ? "Services saved." : ""}</p>
      <CountFreeServices enabled={countFreeServices} save={save} />
    </section>
  );
}

// Whether free and ad-supported options from any service count toward what
// the member can watch. While a change saves, the switch shows it and
// ignores further changes, as Activity emails' does.
function CountFreeServices({
  enabled,
  save,
}: {
  enabled: boolean | null;
  save: (change: ActionInput<"streaming-services">) => Promise<void>;
}) {
  const interactive = useInteractive();
  const [saving, setSaving] = useState<boolean | null>(null);
  const busy = saving !== null;
  const [error, setError] = useState("");
  return (
    <>
      <label className="checkbox">
        <input
          type="checkbox"
          checked={saving ?? enabled ?? true}
          disabled={!interactive || enabled === null}
          aria-disabled={busy}
          onClick={(event) => {
            if (busy) event.preventDefault();
          }}
          onChange={async (event) => {
            if (busy) return;
            const selected = event.target.checked;
            setSaving(selected);
            setError("");
            try {
              await save({ countFreeServices: selected });
            } catch (failure) {
              setError((failure as Error).message);
            } finally {
              setSaving(null);
            }
          }}
        />
        Count free services
      </label>
      <p className="small muted">
        Free services usually show ads. Your saved services always count.
      </p>
      {error && <p className="error">{error}</p>}
    </>
  );
}
