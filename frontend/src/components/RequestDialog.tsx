import { safeServiceCall } from "../lib/safe-service-call";
import { useDialogInteraction } from "../lib/use-dialog-interaction";
import { rentalGuarantees } from "../lib/guarantees";
import { RentalAgreementPanel } from "./RentalAgreementPanel";
import { RENTAL_AGREEMENT_VERSION, RENTAL_AGREEMENT_CLAUSES } from "../lib/rental-agreement";
/**
 * Send a request for a listing.
 *
 * The owner and the request type are not sent: the database derives them from
 * the listing. Rental dates are picked on a calendar that disables past days
 * and days that are already booked (the return day of a booking is part of
 * the booking, like the overlap check on the server), shows the live total
 * while the range is chosen, and is validated again on the server, which
 * also refuses dates that were booked in the meantime. The day count is the
 * return date minus the pickup date, exactly like the server computes it.
 */

import { useRef, useEffect, useState, type FormEvent } from "react";
import { formatPrice, type ListingSummary } from "../services/marketplace";
import { marketplaceEmailDeliveryMessage } from "../services/marketplace-emails";
import {
  MAX_RENTAL_DAYS,
  MAX_REQUEST_MESSAGE,
  overlapsBookedRange,
  rentalDayCount,
  validateRentalDates,
  type BookedRange,
  type RequestActionResult,
  type RequestsService,
} from "../services/requests";
import { RentalCalendar } from "./RentalCalendar";

const today = (): string => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo" }).format(new Date());

function shortDate(value: string): string {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" }).format(
    new Date(`${value}T00:00:00`),
  );
}

const rupees = (value: number): string => `Rs. ${value.toLocaleString("en-LK", { maximumFractionDigits: 2 })}`;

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
  const [guarantee, setGuarantee] = useState("");
  const [agreementAccepted, setAgreementAccepted] = useState(false);
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [busy, setBusy] = useState(false);
  const actionLock = useRef(false);
  const dialogRef = useDialogInteraction(onClose, busy);
  const [error, setError] = useState("");
  const [result, setResult] = useState<RequestActionResult | null>(null);
  const [booked, setBooked] = useState<BookedRange[]>([]);
  const [bookedNote, setBookedNote] = useState("");

  const guaranteeOptions = rentalGuarantees(listing.guaranteeOptions);
  const isRent = listing.type === "rent";
  useEffect(() => { setAgreementAccepted(false); }, [startDate, endDate, guarantee, listing.id, listing.price, listing.title]);

  useEffect(() => {
    if (!isRent) return;
    let active = true;
    void safeServiceCall(() => service.fetchBookedRanges(listing.id)).then((response) => {
      if (!active) return;
      if (response.error) {
        setBookedNote("The booked dates could not be loaded. The server still checks your dates.");
      } else {
        setBooked(response.data);
      }
    });
    return () => {
      active = false;
    };
  }, [isRent, listing.id, service]);

  /**
   * First click chooses the pickup day; the second chooses the return day.
   * Clicking an earlier day restarts the selection. A return day that would
   * run past the rental limit or cross a booking is refused with the reason,
   * and the selection stays on the pickup day.
   */
  const pickDay = (day: string) => {
    setError("");
    if (!startDate || (startDate && endDate)) {
      setStartDate(day);
      setEndDate("");
      return;
    }
    if (day <= startDate) {
      setStartDate(day);
      return;
    }
    const days = rentalDayCount(startDate, day);
    if (days > MAX_RENTAL_DAYS) {
      setError(`Rentals are limited to ${MAX_RENTAL_DAYS} days. Choose a return date within ${MAX_RENTAL_DAYS} days of the pickup.`);
      return;
    }
    const clash = overlapsBookedRange(startDate, day, booked);
    if (clash) {
      setError(
        `Those dates cross an already booked range (${shortDate(clash.startDate)} – ${shortDate(clash.endDate)}). Choose other dates.`,
      );
      return;
    }
    setEndDate(day);
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (actionLock.current || result) return;

    if (isRent) {
      const dateProblem = validateRentalDates(startDate, endDate);
      if (dateProblem) {
        setError(dateProblem);
        return;
      }
      const clash = overlapsBookedRange(startDate, endDate, booked);
      if (clash) {
        setError(
          `Those dates are already booked (${shortDate(clash.startDate)} – ${shortDate(clash.endDate)}). Choose other dates.`,
        );
        return;
      }
    }

    if (isRent && guaranteeOptions.length > 0 && !guaranteeOptions.includes(guarantee)) { setError("Choose a guarantee option offered by the owner."); return; }
    if (isRent && !agreementAccepted) { setError("Please read and accept the rental agreement."); return; }
    if (message.trim().length > MAX_REQUEST_MESSAGE) { setError("Your message is too long."); return; }
    actionLock.current = true;
    setBusy(true);
    setError("");

    const response = await safeServiceCall(() => service.submitRequest(listing.id, {
      startDate: isRent ? startDate : null,
      endDate: isRent ? endDate : null,
      message,
      selectedGuarantee: isRent ? guarantee || null : null,
      agreementAccepted: isRent && agreementAccepted,
      agreementVersion: isRent ? RENTAL_AGREEMENT_VERSION : null,
      agreementDetails: isRent ? { item: listing.title, pickup_date: startDate, return_date: endDate, guarantee: guarantee || null, daily_price: listing.price, total: Math.round(listing.price * rentalDayCount(startDate, endDate) * 100) / 100 } : null,
    }));

    actionLock.current = false;
    setBusy(false);

    if (response.error) {
      setError(response.error.message);
      return;
    }

    setResult(response.data);
    onSubmitted?.(response.data);
  };

  const retryEmail = async () => {
    if (!result || result.emailDelivery?.status !== "failed" || actionLock.current) return;
    actionLock.current = true;
    setBusy(true);
    setError("");
    const response = await safeServiceCall(() => service.retryRequestEmail(result.id, "request_submitted"));
    actionLock.current = false;
    setBusy(false);
    if (response.error) {
      setError(response.error.message);
      return;
    }
    setResult(current => current ? { ...current, emailDelivery: response.data } : current);
  };

  const days = startDate && endDate ? rentalDayCount(startDate, endDate) : null;
  const total = days !== null && listing.price > 0 ? days * listing.price : null;

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={() => { if (!busy) onClose(); }}>
      <div ref={dialogRef} tabIndex={-1} className="modal request-dialog" role="dialog" aria-modal="true" aria-label="Send a request" onMouseDown={(event) => event.stopPropagation()}>
        <button type="button" className="modal-close" disabled={busy} onClick={onClose} aria-label="Close">
          ×
        </button>

        {result ? (
          <div className="success-state">
            <span className="success-icon" aria-hidden="true">
              ✓
            </span>
            <h3>Request sent</h3>
            <p>
              The owner has to accept or decline it. Contact details are shared only after acceptance.
              Track the result in Requests Sent.
            </p>
            {result.emailDelivery && <p className={result.emailDelivery.status === "failed" ? "error-text" : "helper"} role={result.emailDelivery.status === "failed" ? "alert" : "status"}>
              {marketplaceEmailDeliveryMessage(result.emailDelivery)}
            </p>}
            {error && <p className="error-text" role="alert">{error}</p>}
            {result.emailDelivery?.status === "failed" && <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void retryEmail()}>{busy ? "Retrying email…" : "Retry confirmation email"}</button>}
            {isRent && (
              <p className="helper">
                These dates are requested, not reserved. They are reserved for you when the owner accepts.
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
              <div className="rental-picker">
                <RentalCalendar today={today()} booked={booked} startDate={startDate} endDate={endDate} onPick={pickDay} />

                <p className="rental-summary helper" aria-live="polite">
                  {startDate && endDate
                    ? `Pickup ${shortDate(startDate)} · Return ${shortDate(endDate)} · ${days} ${days === 1 ? "day" : "days"}`
                    : startDate
                      ? `Pickup ${shortDate(startDate)} · now choose a return date`
                      : "Choose a pickup date, then a return date."}
                </p>

                {total !== null && days !== null && (
                  <p className="rental-total">
                    <strong>{rupees(total)}</strong> total · {days} {days === 1 ? "day" : "days"} at {rupees(listing.price)}
                    {listing.pricePeriod && listing.pricePeriod !== "day" ? ` / ${listing.pricePeriod}` : " / day"}
                  </p>
                )}
              </div>
            )}

            {isRent && booked.length > 0 && (
              <p className="helper">
                Already booked:{" "}
                {booked.map((range) => `${shortDate(range.startDate)} – ${shortDate(range.endDate)}`).join(", ")}
              </p>
            )}
            {isRent && bookedNote && <p className="helper">{bookedNote}</p>}

            {isRent && <fieldset><legend>Choose a guarantee</legend>{guaranteeOptions.length ? guaranteeOptions.map(option => <label className="check-row" key={option}><input type="radio" name="guarantee" value={option} checked={guarantee === option} onChange={() => setGuarantee(option)} /><span>{option}</span></label>) : <p>The owner has not required a guarantee for this listing.</p>}<p className="helper">Choose one option. ID custody is only permitted where law and issuer rules allow it; otherwise choose an owner-offered alternative. Your choice is recorded with the request. Visual-only checks and temporary custody are different options. Never upload ID photos.</p></fieldset>}
            <label>
              Message to the owner (optional)
              <textarea
                value={message}
                onChange={(event) => setMessage(event.target.value)}
                maxLength={MAX_REQUEST_MESSAGE}
                placeholder="When and where could you collect it?"
              />
            </label>

            {isRent && <RentalAgreementPanel compact agreement={{ version: RENTAL_AGREEMENT_VERSION, clauses: RENTAL_AGREEMENT_CLAUSES, item: listing.title, pickup_date: startDate, return_date: endDate, guarantee: guarantee || null, daily_price: listing.price, total: total ?? 0 }} checked={agreementAccepted} onChange={setAgreementAccepted} disabled={busy} />}
            <div className="no-payment">
              <strong>No payment is collected here.</strong>
              <p>Vikka.lk does not process payments. Arrange payment and collection directly.</p>
            </div>

            {error && (
              <p className="error-text" role="alert">
                {error}
              </p>
            )}

            <button type="submit" className="btn btn-primary full" disabled={busy || (isRent && !agreementAccepted)}>
              {busy ? "Sending…" : "Send request"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}