/**
 * Send a request for a listing (Minura's service, wired by Dasun).
 *
 * The owner and the request type are not sent: the database derives them from
 * the listing. Rental dates are validated here for quick feedback and again
 * on the server.
 */

import { useState, type FormEvent } from "react";
import { formatPrice, type ListingSummary } from "../services/marketplace";
import {
  MAX_REQUEST_MESSAGE,
  validateRentalDates,
  type RequestActionResult,
  type RequestsService,
} from "../services/requests";

const today = (): string => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo" }).format(new Date());

export function RequestDialog({
  listing,
  service,
  onClose,
  onSubmitted,
}: {
  listing: ListingSummary;
  service: RequestsService;
  onClose: () => void;
  onSubmitted?: (result: RequestActionResult) => void;
}) {
  const [message, setMessage] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<RequestActionResult | null>(null);

  const isRent = listing.type === "rent";

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;

    if (isRent) {
      const dateProblem = validateRentalDates(startDate, endDate);
      if (dateProblem) {
        setError(dateProblem);
        return;
      }
    }

    setBusy(true);
    setError("");

    const response = await service.submitRequest(listing.id, {
      startDate: isRent ? startDate : null,
      endDate: isRent ? endDate : null,
      message,
    });

    setBusy(false);

    if (response.error) {
      setError(response.error.message);
      return;
    }

    setResult(response.data);
    onSubmitted?.(response.data);
  };

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Send a request" onMouseDown={(event) => event.stopPropagation()}>
        <button type="button" className="modal-close" onClick={onClose} aria-label="Close">
          ×
        </button>

        {result ? (
          <div className="success-state">
            <span className="success-icon" aria-hidden="true">
              ✓
            </span>
            <h3>Request sent</h3>
            <p>
              The owner has to accept or decline it. Contact details stay hidden until they accept.
            </p>
            {isRent && (
              <p className="helper">
                These dates are requested, not reserved. Confirmed bookings arrive with the next release.
              </p>
            )}
            <button type="button" className="btn btn-primary" onClick={onClose}>
              Done
            </button>
          </div>
        ) : (
          <form className="flow-body form-stack" onSubmit={submit} noValidate>
            <span className="step-label">Send a request</span>
            <h2>{listing.title}</h2>
            <p className="helper">
              {listing.typeLabel} · {formatPrice(listing)} · {listing.location}
            </p>

            {isRent && (
              <div className="split-fields">
                <label>
                  Pickup date
                  <input
                    type="date"
                    required
                    min={today()}
                    value={startDate}
                    onChange={(event) => setStartDate(event.target.value)}
                  />
                </label>
                <label>
                  Return date
                  <input
                    type="date"
                    required
                    min={startDate || today()}
                    value={endDate}
                    onChange={(event) => setEndDate(event.target.value)}
                  />
                </label>
              </div>
            )}

            <label>
              Message to the owner (optional)
              <textarea
                value={message}
                onChange={(event) => setMessage(event.target.value)}
                maxLength={MAX_REQUEST_MESSAGE}
                placeholder="When and where could you collect it?"
              />
            </label>

            <div className="no-payment">
              <strong>No payment is collected here.</strong>
              <p>Vikka.lk does not process payments. Arrange payment and collection directly.</p>
            </div>

            {error && (
              <p className="error-text" role="alert">
                {error}
              </p>
            )}

            <button type="submit" className="btn btn-primary full" disabled={busy}>
              {busy ? "Sending…" : "Send request"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
