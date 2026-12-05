import { RENTAL_AGREEMENT_VERSION, RENTAL_AGREEMENT_CLAUSES, type RentalAgreement } from "../lib/rental-agreement";

export function RentalAgreementPanel({ agreement, checked, onChange, owner = false, disabled = false, compact = false }: { agreement: RentalAgreement; checked?: boolean; onChange?: (checked: boolean) => void; owner?: boolean; disabled?: boolean; compact?: boolean }) {
  const consent = onChange && <div className="compact-consent">
    <label className="agreement-consent"><input type="checkbox" checked={Boolean(checked)} disabled={disabled} onChange={e => onChange(e.target.checked)} /><span>{owner ? "I have read and agree to the Rental Agreement and my responsibilities as the owner." : "I have read and agree to the Rental Agreement, my selected guarantee and to return the item by the selected return date."}</span></label>
    <a className="agreement-link" href="/rental-agreement.html" target="_blank" rel="noopener noreferrer">Read Rental Agreement (opens in a new tab)</a>
  </div>;
  if (compact) return <section aria-label="Rental agreement">{consent}</section>;
  return <section className="rental-agreement" aria-label="Rental agreement">
    <div className="agreement-heading"><div><span className="step-label">REVIEW & AGREE</span><h3>Rental agreement</h3></div><span className="badge">{agreement.version || RENTAL_AGREEMENT_VERSION}</span></div>
    <dl className="agreement-summary"><div><dt>Item</dt><dd>{agreement.item}</dd></div><div><dt>Pickup</dt><dd>{agreement.pickup_date || "Choose a date"}</dd></div><div><dt>Return by</dt><dd>{agreement.return_date || "Choose a date"}</dd></div><div><dt>Selected guarantee</dt><dd>{agreement.guarantee || "No guarantee selected"}</dd></div><div><dt>Rental total</dt><dd>Rs. {Number(agreement.total || 0).toLocaleString("en-LK")}</dd></div></dl>
    <ol className="agreement-clauses">{(agreement.clauses ?? RENTAL_AGREEMENT_CLAUSES).map(clause => <li key={clause}>{clause}</li>)}</ol>
    <p className="agreement-warning">Before using identity-document custody, check applicable law and the issuing institution’s rules. Never upload an ID number or ID photo to Vikka.</p>
    {consent}
    {agreement.customer_agreed_at && <p className="helper">Customer accepted: {new Date(agreement.customer_agreed_at).toLocaleString()}</p>}
    {agreement.owner_agreed_at && <p className="helper">Owner accepted: {new Date(agreement.owner_agreed_at).toLocaleString()}</p>}
  </section>;
}
