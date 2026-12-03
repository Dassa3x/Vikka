/**
 * Registration number form (Malsha, Day 1).
 *
 * The value is stored once through the database function, which trims,
 * upper-cases and validates it. After it is set the student cannot change it.
 */

import { useState, type FormEvent } from "react";
import type { ProfileService } from "../services/profile";

export function RegistrationNumberForm({
  service,
  initialValue,
  onSaved,
}: {
  service: ProfileService;
  initialValue: string | null;
  onSaved?: (value: string) => void;
}) {
  const [value, setValue] = useState("");
  const [saved, setSaved] = useState<string | null>(initialValue);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;

    setBusy(true);
    setError("");
    const result = await service.setRegistrationNumber(value);
    setBusy(false);

    if (result.error) {
      setError(result.error.message);
      return;
    }

    setSaved(result.data);
    setValue("");
    onSaved?.(result.data);
  };

  if (saved) {
    return (
      <div className="form-stack">
        <h2>Registration number</h2>
        <p>
          <strong>{saved}</strong>
        </p>
        <p className="helper">
          Your registration number is stored once and is never shown to other students. Only an admin
          process can change it.
        </p>
      </div>
    );
  }

  return (
    <form className="form-stack" onSubmit={submit}>
      <h2>Registration number</h2>
      <label>
        CINEC registration number
        <input
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder="e.g. CIN/2023/0042"
          autoComplete="off"
          required
        />
        <small>4–40 characters: letters, numbers, / and -. It can be saved only once.</small>
      </label>

      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}

      <button type="submit" className="btn btn-secondary" disabled={busy}>
        {busy ? "Saving…" : "Save registration number"}
      </button>
    </form>
  );
}
