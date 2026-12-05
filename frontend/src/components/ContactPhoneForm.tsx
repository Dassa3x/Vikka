/**
 * Contact phone form (03 Dec 2026).
 *
 * The number is saved through the database function, which trims, validates
 * the Sri Lankan formats and normalises the value to +94 form. Unlike the
 * registration number it can be changed or removed at any time. It is
 * format-checked only and is never claimed as verified; the client has no
 * UPDATE grant on the column, so the function is the only write path.
 */

import { useState, type FormEvent } from "react";
import type { ProfileService } from "../services/profile";

export function ContactPhoneForm({
  service,
  initialValue,
}: {
  service: ProfileService;
  initialValue: string | null;
}) {
  const [value, setValue] = useState("");
  const [saved, setSaved] = useState<string | null>(initialValue);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const save = async (next: string) => {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");

    const result = await service.setMyContactPhone(next);
    setBusy(false);

    if (result.error) {
      setError(result.error.message);
      return;
    }

    setSaved(result.data);
    setValue("");
    setMessage(result.data ? "Phone number saved." : "Phone number removed.");
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void save(value);
  };

  return (
    <form className="form-stack" onSubmit={submit}>
      <h2>Contact phone number</h2>

      {saved ? (
        <p>
          <strong>{saved}</strong>
          {" · "}
          <button type="button" className="link-button" onClick={() => void save("")} disabled={busy}>
            Remove
          </button>
        </p>
      ) : (
        <p className="helper">No phone number saved yet.</p>
      )}

      <label>
        Sri Lankan phone number
        <input
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder="e.g. 0712 345 678 or +94 71 234 5678"
          autoComplete="tel"
        />
        <small>
          Shared with the other participant of your requests so you can agree
          the handover. It is format-checked, not verified, and is never shown
          next to your registration number.
        </small>
      </label>

      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {message && <p role="status">{message}</p>}

      <button type="submit" className="btn btn-secondary" disabled={busy || value.trim().length === 0}>
        {busy ? "Saving…" : saved ? "Save new number" : "Save phone number"}
      </button>
    </form>
  );
}