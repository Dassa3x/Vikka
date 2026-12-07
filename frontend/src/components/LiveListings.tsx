import { safeServiceCall } from "../lib/safe-service-call";
import { WishlistButton } from "./Wishlist";
import { DEFAULT_RENTAL_GUARANTEES, MAX_CUSTOM_GUARANTEE_OPTIONS, effectiveRentalGuarantees, rentalGuarantees } from "../lib/guarantees";
import { ListingCommunity } from "./CommunityFeatures";
import { RequestEntry } from "./LiveRequests";
import { useCallback, useEffect, useState, useRef } from "react";
import { useDialogInteraction } from "../lib/use-dialog-interaction";
import { supabase } from "../lib/supabase";
import { createListingsService, DEFAULT_LISTING_INPUT_LIMITS, LISTING_STATUS_LABELS, LISTING_TYPES, LISTING_TYPE_LABELS, LISTING_CONDITIONS, LISTING_LOCATIONS, parseEstimatedItemValue, parsePrice, validateListingDraft, type ListingDraftInput, type ListingFeeQuote, type ListingInputLimits, type ListingRecord, type ListingImageRecord } from "../services/listings";
import { createAdminService } from "../services/admin";
import { createMarketplaceService, formatPrice, type BrowseResult, type ListingSummary, type CategoryRecord, type BrowseSort } from "../services/marketplace";
import { createModerationService } from "../services/moderation";
import { PhotoPicker } from "./PhotoPicker";
import { AdminPendingQueue } from "./AdminPendingQueue";
import { ErrorBlock, LoadingBlock } from "./Feedback";

const listings = createListingsService(supabase);
const marketplace = createMarketplaceService(supabase);
const marketplaceSettings = createAdminService(supabase);
const moderation = createModerationService(supabase);
const emptyDraft: ListingDraftInput = { listingType: "rent", title: "", description: "", categoryId: null, location: "", condition: "", price: null, estimatedItemValue: null, guaranteeOptions: [...DEFAULT_RENTAL_GUARANTEES] };
const isSuggestedGuarantee = (option: string) => (DEFAULT_RENTAL_GUARANTEES as readonly string[]).includes(option);
const formatLkrAmount = (amount: number) => `Rs. ${amount.toLocaleString("en-LK", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

export function ListingThumbnail({ url, title, unavailable = false }: { url?: string; title: string; unavailable?: boolean }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  return <div className="listing-thumbnail">{url && failedUrl !== url
    ? <img src={url} alt={title} loading="lazy" decoding="async" onError={() => setFailedUrl(url)} />
    : <div className="listing-photo-placeholder"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3" /><circle cx="8" cy="8" r="1.5" /><path d="m3 17 5-5 4 4 3-3 6 6" /></svg><span>{unavailable || failedUrl === url ? "Photo unavailable" : "No photo"}</span></div>}</div>;
}

export function MarketplaceCard({ item, openItem }: { item: ListingSummary; openItem: (id: string) => void }) {
  return <article className="listing-card"><button className="live-card-link" aria-label={`View ${item.title}`} onClick={() => openItem(item.id)}>
    <ListingThumbnail url={item.photos[0]?.url} title={item.title} unavailable={item.photosFailed} />
    <div className="card-content">
      <div className="listing-card-labels"><span className="listing-type-badge">{item.typeLabel}</span><span className="listing-card-category">{item.categoryName}</span></div>
      <h3>{item.title}</h3>
      <p className="listing-card-description">{item.description?.trim() || "No description provided. Open this listing for available details."}</p>
      <strong>{formatPrice(item)}</strong>
      <div className="listing-card-meta"><span>{item.location}</span>{item.condition && <span>{item.condition}</span>}</div>
      <span className="listing-card-details">View details <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M5 12h14m-5-5 5 5-5 5" /></svg></span>
    </div>
  </button></article>;
}

export function LiveListingForm({ close, existing }: { close: () => void; existing?: ListingRecord }) {
  const [draft, setDraft] = useState<ListingDraftInput>(existing ? { listingType: existing.listing_type, title: existing.title, description: existing.description ?? "", categoryId: existing.category_id, location: existing.location, condition: existing.condition ?? "", price: existing.price, estimatedItemValue: existing.estimated_item_value, guaranteeOptions: effectiveRentalGuarantees(existing.guarantee_options ?? [], existing.guarantee_options_explicit === true), pickupLocation: existing.pickup_location } : emptyDraft);
  const [price, setPrice] = useState(existing?.price == null ? "" : String(existing.price));
  const [estimatedValue, setEstimatedValue] = useState(existing?.estimated_item_value == null ? "" : String(existing.estimated_item_value));
  const [files, setFiles] = useState<File[]>([]);
  const [savedPhotos, setSavedPhotos] = useState<Array<ListingImageRecord & { url: string | null }>>([]);
  const [photosLoading, setPhotosLoading] = useState(Boolean(existing));
  const [photoError, setPhotoError] = useState("");
  const [photoBusyId, setPhotoBusyId] = useState<string | null>(null);
  const [categories, setCategories] = useState<CategoryRecord[]>([]);
  const [listingLimits, setListingLimits] = useState<ListingInputLimits>(DEFAULT_LISTING_INPUT_LIMITS);
  const [limitsWarning, setLimitsWarning] = useState("");
  const [feeQuote, setFeeQuote] = useState<ListingFeeQuote | null>(null);
  const [feeQuoteLoading, setFeeQuoteLoading] = useState(false);
  const [feeQuoteError, setFeeQuoteError] = useState("");
  const [loadedFeeQuoteKey, setLoadedFeeQuoteKey] = useState("");
  const [confirmedFeeQuoteKey, setConfirmedFeeQuoteKey] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [savedId, setSavedId] = useState<string | null>(existing?.id ?? null);
  const [uncertainCreate, setUncertainCreate] = useState(false);
  const [photosSaved, setPhotosSaved] = useState(Boolean(existing));
  const [done, setDone] = useState(false);
  const [submittedListing, setSubmittedListing] = useState<ListingRecord | null>(null);
  const [terms, setTerms] = useState(false);
  const lock = useRef(false);
  const patch = (value: Partial<ListingDraftInput>) => setDraft(current => ({ ...current, ...value }));
  const customGuarantees = draft.guaranteeOptions
    .map((option, index) => ({ option, index }))
    .filter(({ option }) => !isSuggestedGuarantee(option));
  const selectedDefaultGuarantees = draft.guaranteeOptions.filter(isSuggestedGuarantee).length;
  const maxCustomGuarantees = Math.min(MAX_CUSTOM_GUARANTEE_OPTIONS, Math.max(0, listingLimits.maxGuaranteeOptions - selectedDefaultGuarantees));
  const selectedCategory = categories.find(category => category.id === draft.categoryId);
  const requiresCondition = selectedCategory?.requires_condition ?? true;
  const parsedPrice = parsePrice(draft.listingType, price, listingLimits.maxPrice);
  const parsedEstimatedValue = draft.listingType === "exchange"
    ? parseEstimatedItemValue(estimatedValue, listingLimits.maxPrice)
    : { value: null as number | null };
  const previousFeeBasisKey = existing
    ? JSON.stringify([existing.listing_type, existing.listing_type === "exchange" ? existing.estimated_item_value : existing.listing_type === "donate" ? null : existing.price])
    : "";
  const currentFeeBasisKey = JSON.stringify([draft.listingType, draft.listingType === "exchange" ? parsedEstimatedValue.value : draft.listingType === "donate" ? null : parsedPrice.price]);
  const feeBasisChanged = Boolean(existing && previousFeeBasisKey !== currentFeeBasisKey);
  const hasPreviouslyPublishedFeeBenefit = Boolean(existing && ["paid", "free_published", "legacy_exempt", "donation"].includes(existing.listing_fee_status));
  const quoteRequiresConfirmation = !hasPreviouslyPublishedFeeBenefit || feeBasisChanged;
  const feeQuoteRequestKey = JSON.stringify([draft.listingType, parsedPrice.price, parsedEstimatedValue.value, existing?.id ?? null]);
  const feeQuoteInputIsValid = draft.listingType === "donate"
    || (!parsedPrice.error && (draft.listingType !== "exchange" || !parsedEstimatedValue.error));
  useEffect(() => {
    setConfirmedFeeQuoteKey("");
    if (!quoteRequiresConfirmation || !feeQuoteInputIsValid) {
      setFeeQuote(null);
      setLoadedFeeQuoteKey("");
      setFeeQuoteError("");
      setFeeQuoteLoading(false);
      return;
    }
    let active = true;
    setFeeQuote(null);
    setLoadedFeeQuoteKey("");
    setFeeQuoteError("");
    setFeeQuoteLoading(true);
    const timer = window.setTimeout(() => {
      void safeServiceCall(() => listings.fetchListingFeeQuote({
        listingType: draft.listingType,
        price: parsedPrice.price,
        estimatedItemValue: parsedEstimatedValue.value,
      }, existing?.id)).then(result => {
        if (!active) return;
        setFeeQuoteLoading(false);
        if (result.error) setFeeQuoteError(result.error.message);
        else {
          setFeeQuote(result.data);
          setLoadedFeeQuoteKey(feeQuoteRequestKey);
        }
      });
    }, 180);
    return () => { active = false; window.clearTimeout(timer); };
  }, [draft.listingType, parsedPrice.price, parsedPrice.error, parsedEstimatedValue.value, parsedEstimatedValue.error, existing?.id, feeQuoteRequestKey, feeQuoteInputIsValid, quoteRequiresConfirmation]);
  useEffect(() => { let active = true; void safeServiceCall(() => marketplace.fetchCategories()).then(result => { if (active) { if (result.error) setError(result.error.message); else setCategories(result.data); } }); return () => { active = false; }; }, []);
  useEffect(() => { let active = true; void safeServiceCall(() => marketplaceSettings.fetchMarketplaceSettings()).then(result => { if (!active) return; if (result.error) setLimitsWarning("Current marketplace limits could not be loaded; the server will still enforce the active rules."); else { setListingLimits(result.data.limits); setLimitsWarning(""); } }); return () => { active = false; }; }, []);
  const photoLoadVersion = useRef(0);
  const refreshSavedPhotos = useCallback(async (listingId: string) => {
    const version = ++photoLoadVersion.current;
    setPhotosLoading(true);
    setPhotoError("");
    const own = await safeServiceCall(() => listings.fetchOwnListing(listingId));
    if (version !== photoLoadVersion.current) return;
    if (own.error) {
      setPhotoError(own.error.message);
      setPhotosLoading(false);
      return;
    }
    const signed = await listings.fetchOwnListingPhotos([listingId]);
    if (version !== photoLoadVersion.current) return;
    const signedById = new Map((signed.data.photos[listingId] ?? []).map(photo => [photo.id, photo.url]));
    setSavedPhotos(own.data.images.map(image => ({ ...image, url: signedById.get(image.id) ?? null })));
    setPhotoError(signed.error?.message ?? "");
    setPhotosLoading(false);
  }, []);
  useEffect(() => {
    if (!existing) return;
    void refreshSavedPhotos(existing.id);
    return () => { photoLoadVersion.current++; };
  }, [existing?.id, refreshSavedPhotos]);
  async function removeSavedPhoto(photo: ListingImageRecord & { url: string | null }) {
    if (!existing || photoBusyId) return;
    setPhotoBusyId(photo.id);
    setPhotoError("");
    const result = await safeServiceCall(() => listings.removeListingPhoto(existing.id, photo.id, photo.storage_path));
    setPhotoBusyId(null);
    if (result.error) {
      setPhotoError(result.error.message);
      return;
    }
    setSavedPhotos(current => current.filter(image => image.id !== photo.id));
    setPhotosSaved(false);
    if (!result.data.storageRemoved) setPhotoError("The photo was removed from the listing, but its stored file could not be cleaned up.");
  }
  async function save(submit: boolean) {
    if (lock.current || uncertainCreate) return;
    const parsed = parsePrice(draft.listingType, price, listingLimits.maxPrice);
    const parsedEstimate = draft.listingType === "exchange"
      ? parseEstimatedItemValue(estimatedValue, listingLimits.maxPrice)
      : { value: null as number | null };
    const input = {
      ...draft,
      price: parsed.price,
      estimatedItemValue: draft.listingType === "exchange" ? parsedEstimate.value : null,
      guaranteeOptions: draft.listingType === "rent" ? rentalGuarantees(draft.guaranteeOptions) : [],
    };
    const validation = Object.values(validateListingDraft(input, listingLimits, { requiresCondition }));
    const quoteIsCurrent = loadedFeeQuoteKey === feeQuoteRequestKey && feeQuote !== null;
    if (parsed.error || parsedEstimate.error || validation.length || (submit && !terms)) {
      setError(parsed.error || parsedEstimate.error || validation.join(" ") || "Confirm the item follows the policy.");
      return;
    }
    if (submit && quoteRequiresConfirmation && (!quoteIsCurrent || confirmedFeeQuoteKey !== feeQuoteRequestKey)) {
      setError(feeQuoteLoading ? "Checking the current listing fee…" : feeQuoteError || "Review and confirm the current listing fee before submitting.");
      return;
    }
    lock.current = true; setBusy(true); setError("");
    try {
      let id = savedId;
      const previousId = id;
      const saved = previousId ? await safeServiceCall(() => listings.updateOwnListing(previousId, input, listingLimits, { requiresCondition })) : await safeServiceCall(() => listings.createDraftListing(input, listingLimits, { requiresCondition }));
      if (saved.error) {
        if (!previousId && ["unexpected", "network", "unknown", "invalid_response"].includes(saved.error.code)) {
          setUncertainCreate(true);
          setError(`${saved.error.message} Check My Listings before creating another draft; the first save may have reached the server.`);
        } else setError(saved.error.message);
        return;
      }
      id = saved.data.id; setSavedId(id);
      if (!photosSaved) {
        const uploadedFiles = files;
        const upload = await safeServiceCall(() => listings.uploadListingPhotos(id, uploadedFiles, listingLimits));
        if (upload.error) { setError(`${upload.error.message} Your draft is saved in My Listings. Retry here without creating another listing.`); return; }
        setPhotosSaved(true);
        if (uploadedFiles.length > 0) {
          setFiles([]);
          await refreshSavedPhotos(id);
        }
      }
      if (submit) {
        const result = await safeServiceCall(() => listings.submitListingForReview(
          id,
          quoteRequiresConfirmation ? feeQuote ?? undefined : undefined,
        ));
        if (result.error) {
          setError(result.error.message);
          if (/listing fee changed/i.test(result.error.message)) {
            setConfirmedFeeQuoteKey("");
            const refreshed = await safeServiceCall(() => listings.fetchListingFeeQuote({
              listingType: draft.listingType,
              price: parsed.price,
              estimatedItemValue: input.estimatedItemValue,
            }, existing?.id));
            if (refreshed.data) {
              setFeeQuote(refreshed.data);
              setLoadedFeeQuoteKey(feeQuoteRequestKey);
              setFeeQuoteError("");
            } else if (refreshed.error) setFeeQuoteError(refreshed.error.message);
          }
          return;
        }
        setSubmittedListing(result.data);
        setDone(true);
      } else close();
    } catch { setError("The listing update could not be confirmed. Check My Listings before retrying."); } finally { lock.current = false; setBusy(false); }
  }
  if (done) {
    const feeWillBeDueAfterApproval = submittedListing?.listing_fee_status === "fee_due" && submittedListing.listing_fee_amount > 0;
    return <main className="section"><div className="panel"><h1>Your listing is awaiting admin approval</h1>
      {feeWillBeDueAfterApproval
        ? <p>No payment is collected at submission. If approved, this listing will stay private as “Approved — Awaiting Payment” until Vikka verifies payment of {formatLkrAmount(submittedListing.listing_fee_amount)} LKR for this listing.</p>
        : <p>No payment is collected at submission. If approved, this first-free or donation listing will publish immediately. Check My Listings for the decision and any rejection reason.</p>}
      <button className="btn btn-primary" onClick={close}>Return to dashboard</button></div></main>;
  }
  return <main className="section live-listing-form"><button className="back-link" disabled={busy || photoBusyId !== null} onClick={close}>← Back to dashboard</button><h1>{existing ? "Edit listing details" : "Post an item"}</h1><p>Save a draft or submit for admin review. Only approved listings are public.</p>
    {limitsWarning && <p role="status" className="helper">{limitsWarning}</p>}
    <form className="panel form-stack" onSubmit={event => { event.preventDefault(); void save(true); }}>
      <fieldset disabled={busy || uncertainCreate || photoBusyId !== null} className="form-stack">
        <label>Listing type<select value={draft.listingType} onChange={e => patch({ listingType: e.target.value as ListingDraftInput["listingType"] })}>{LISTING_TYPES.map(type => <option key={type} value={type}>{type.toUpperCase()}</option>)}</select></label>
        <label>Listing title<input value={draft.title} maxLength={listingLimits.maxTitleChars} onChange={e => patch({ title: e.target.value })} required /></label>
        <label>Description<textarea value={draft.description} maxLength={listingLimits.maxDescriptionChars} onChange={e => patch({ description: e.target.value })} required /></label>
        <div className="split-fields"><label>Category<select value={draft.categoryId ?? ""} onChange={e => patch({ categoryId: Number(e.target.value) || null })} required><option value="">Select category</option>{categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label>Condition{requiresCondition ? "" : " (optional)"}<select value={draft.condition} onChange={e => patch({ condition: e.target.value })} required={requiresCondition}><option value="">Select condition</option>{LISTING_CONDITIONS.map(c => <option key={c}>{c}</option>)}</select></label></div>
        <label>General area<select value={draft.location} onChange={e => patch({ location: e.target.value })} required><option value="">Select area</option>{LISTING_LOCATIONS.map(l => <option key={l}>{l}</option>)}</select></label>
        {draft.listingType === "rent" && <label>Rental rate (LKR per day)<input type="number" min="0.01" max={listingLimits.maxPrice} step="0.01" value={price} onChange={e => setPrice(e.target.value)} required /></label>}
        {draft.listingType === "sell" && <label>Asking price (LKR)<input type="number" min="0.01" max={listingLimits.maxPrice} step="0.01" value={price} onChange={e => setPrice(e.target.value)} required /></label>}
        {draft.listingType === "exchange" && <div className="split-fields">
          <label>Estimated item value (LKR)<input type="number" min="0.01" max={listingLimits.maxPrice} step="0.01" value={estimatedValue} onChange={e => setEstimatedValue(e.target.value)} required /><small>Used only to calculate Vikka’s listing fee.</small></label>
          <label>Cash amount agreed between the parties (LKR, optional)<input type="number" min="0" max={listingLimits.maxPrice} step="0.01" value={price} onChange={e => setPrice(e.target.value)} /><small>This is separate from estimated item value and the Vikka listing fee.</small></label>
        </div>}
        {draft.listingType === "donate" && <p className="helper">Donation price: {formatLkrAmount(0)}. Donations do not use your first-free listing.</p>}
        {quoteRequiresConfirmation ? <section className="listing-fee-preview" aria-labelledby="listing-fee-title">
          <div className="listing-fee-heading"><span>LISTING FEE</span><h2 id="listing-fee-title">Confirm before submission</h2></div>
          {feeQuoteLoading && <p role="status">Checking the current listing fee…</p>}
          {!feeQuoteInputIsValid && !feeQuoteLoading && <p className="helper">Enter a valid price or estimated item value to view the listing fee.</p>}
          {feeQuoteError && <p className="error-text" role="alert">{feeQuoteError}</p>}
          {feeQuote && loadedFeeQuoteKey === feeQuoteRequestKey && <>
            <p className="listing-fee-rule">{feeQuote.benefit === "fee_due" ? `Listing fee (${feeQuote.ratePercent}%) — ${formatLkrAmount(feeQuote.feeAmount)}` : feeQuote.message}</p>
            {feeQuote.benefit === "fee_due" && <p>{feeQuote.message}</p>}
            {feeQuote.feeBasis !== null && <p className="helper">Fee basis: {formatLkrAmount(feeQuote.feeBasis)}{draft.listingType === "rent" ? " per day (one-time fee; booking duration does not change it)" : draft.listingType === "exchange" ? " estimated item value (separate from any cash amount)" : " asking price"}.</p>}
            <label className="check-row"><input type="checkbox" checked={confirmedFeeQuoteKey === feeQuoteRequestKey} onChange={event => setConfirmedFeeQuoteKey(event.target.checked ? feeQuoteRequestKey : "")} />I confirm the separate Vikka listing fee shown above (or the stated free listing) before submitting for review.</label>
          </>}
          {existing && hasPreviouslyPublishedFeeBenefit && <p className="helper">This listing was already published. Editing it for review does not create another listing fee.</p>}
        </section> : <p className="helper">This listing was already published; the original listing fee or waiver remains attached to it. No new fee is charged for an edit.</p>}
        {draft.listingType === "exchange" && <p className="helper">Describe the item you want in the listing. The cash amount is optional and stays separate from the estimated item value and listing fee.</p>}
        {draft.listingType === "rent" && (
          <fieldset className="form-stack">
            <legend>Guarantee options</legend>
            <p>Tick the guarantees you will offer. Add up to {maxCustomGuarantees} custom option{maxCustomGuarantees === 1 ? "" : "s"}; the renter chooses from the options selected here. Total limit: {listingLimits.maxGuaranteeOptions}.</p>
            {DEFAULT_RENTAL_GUARANTEES.map(option => (
              <label className="check-row" key={option}>
                <input
                  type="checkbox"
                  checked={draft.guaranteeOptions.includes(option)}
                  onChange={event => {
                    const options = event.target.checked
                      ? [...draft.guaranteeOptions, option]
                      : draft.guaranteeOptions.filter(current => current !== option);
                    patch({ guaranteeOptions: rentalGuarantees(options) });
                  }}
                />
                <span>{option}</span>
              </label>
            ))}
            {customGuarantees.map(({ option, index }, customIndex) => (
              <div className="guarantee-row" key={`custom-${index}`}>
                <label>Custom guarantee option {customIndex + 1}
                  <textarea
                    aria-label={`Custom guarantee option ${customIndex + 1}`}
                    value={option}
                    rows={3}
                    maxLength={120}
                    onChange={event => patch({ guaranteeOptions: draft.guaranteeOptions.map((current, currentIndex) => currentIndex === index ? event.target.value : current) })}
                  />
                </label>
                <button
                  type="button"
                  aria-label={`Remove custom guarantee option ${customIndex + 1}`}
                  onClick={() => patch({ guaranteeOptions: draft.guaranteeOptions.filter((_, currentIndex) => currentIndex !== index) })}
                >Remove custom option {customIndex + 1}</button>
              </div>
            ))}
            <button
              type="button"
              className="btn btn-secondary"
              disabled={draft.guaranteeOptions.length >= listingLimits.maxGuaranteeOptions || customGuarantees.length >= maxCustomGuarantees}
              onClick={() => patch({ guaranteeOptions: [...draft.guaranteeOptions, ""] })}
            >Add custom guarantee</button>
            <p className="helper">Say whether each option is a visual-only check or temporary custody. Do not use document custody where law or issuer rules prohibit it. Never copy, photograph or upload an ID. Remove any option you cannot safely offer.</p>
          </fieldset>
        )}
        {existing && <div className="form-stack">
          <h3>Current photos</h3>
          {photosLoading && <LoadingBlock label="Loading saved photos…" />}
          {photoError && <ErrorBlock message={photoError} onRetry={() => void refreshSavedPhotos(existing.id)} />}
          {!photosLoading && savedPhotos.length === 0 && !photoError && <p>No photos are saved on this listing yet.</p>}
          {savedPhotos.length > 0 && <div className="image-previews">
            {savedPhotos.map((photo, index) => <div className="cover" key={photo.id}>
              {photo.url ? <img src={photo.url} alt={`Saved listing photo ${index + 1}`} /> : <span>Photo unavailable</span>}
              <button type="button" onClick={() => void removeSavedPhoto(photo)} disabled={busy || photoBusyId !== null} aria-label={`Remove saved photo ${index + 1}`}>
                {photoBusyId === photo.id ? "Removing…" : "Remove photo"}
              </button>
            </div>)}
          </div>}
        </div>}
        <PhotoPicker
          files={files}
          onChange={nextFiles => { setFiles(nextFiles); setPhotosSaved(false); }}
          disabled={busy || photosLoading || Boolean(existing && photoError && savedPhotos.length === 0)}
          existingCount={savedPhotos.length}
          maxPhotos={listingLimits.maxListingPhotos}
          maxPhotoBytes={listingLimits.maxPhotoBytes}
        />
        {files.length > 0 && <p className="helper">New photos will be saved with the listing when you continue.</p>}
        <label className="check-row"><input type="checkbox" checked={terms} onChange={e => setTerms(e.target.checked)} />I confirm this item follows the Terms and Prohibited Items policy.</label>
      </fieldset>
      {error && <ErrorBlock message={error} />}
      <div className="wizard-actions"><button type="button" className="btn btn-secondary" disabled={busy || uncertainCreate} onClick={() => void save(false)}>Save draft & exit</button><button className="btn btn-primary" disabled={busy || uncertainCreate}>{busy ? "Saving…" : "Submit for approval"}</button></div>
    </form></main>;
}

export function LiveOwnListings() {
  const [editing, setEditing] = useState<ListingRecord | null>(null);
  const [rows, setRows] = useState<ListingRecord[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [checkoutUrl, setCheckoutUrl] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const actionLock = useRef(false);
  useEffect(() => {
    let active = true;
    setLoading(true);
    void safeServiceCall(() => listings.fetchOwnListings()).then(result => {
      if (!active) return;
      setError(result.error?.message ?? "");
      setRows(result.data?.listings ?? []);
      setLoading(false);
    });
    return () => { active = false; };
  }, [version]);
  async function pay(listingId: string) {
    if (actionLock.current) return;
    actionLock.current = true;
    setBusyId(listingId);
    setError("");
    setCheckoutUrl(null);
    const result = await safeServiceCall(() => listings.createListingFeeCheckout(listingId));
    actionLock.current = false;
    setBusyId(null);
    if (result.error) {
      setError(`${result.error.message} Your listing remains private and no payment has been collected.`);
      return;
    }
    setCheckoutUrl(result.data.checkoutUrl);
  }
  async function withdraw(listingId: string) {
    if (actionLock.current) return;
    actionLock.current = true;
    setBusyId(listingId);
    setError("");
    const result = await safeServiceCall(() => listings.withdrawListing(listingId));
    actionLock.current = false;
    setBusyId(null);
    if (result.error) setError(result.error.message);
    else setVersion(current => current + 1);
  }
  if (editing) return <LiveListingForm key={editing.id} existing={editing} close={() => { setEditing(null); setVersion(v => v + 1); }} />;
  return <section className="panel">
    <div className="panel-title"><h2>Your listings</h2><button className="btn btn-secondary" disabled={loading || busyId !== null} onClick={() => setVersion(v => v + 1)}>Refresh</button></div>
    {error && <ErrorBlock message={error} />}
    {checkoutUrl && <p role="status"><a className="btn btn-primary" href={checkoutUrl}>Continue to secure checkout</a></p>}
    {loading ? <LoadingBlock /> : !error && rows.length === 0 ? <p>No listings yet. Post an item to get started.</p> : rows.map(row => <article className="panel own-listing-row" key={row.id}>
      <h3>{row.title}</h3>
      <p>{row.description}</p>
      <p>{row.location} · {LISTING_TYPE_LABELS[row.listing_type]}</p>
      <p>{row.listing_type === "exchange" && row.estimated_item_value != null
        ? `Estimated item value: ${formatLkrAmount(row.estimated_item_value)} (fee basis). `
        : ""}{row.listing_type !== "donate" && row.price != null
          ? `${row.listing_type === "rent" ? "Rental rate" : row.listing_type === "exchange" ? "Optional agreed cash amount" : "Asking price"}: ${formatLkrAmount(row.price)}${row.listing_type === "rent" ? " / day" : ""}.` : row.listing_type === "donate" ? "Donation: free." : ""}</p>
      <strong>{LISTING_STATUS_LABELS[row.status]}</strong>
      {row.listing_fee_status === "fee_due" && <p className="helper">Separate Vikka listing fee: {formatLkrAmount(row.listing_fee_amount)} LKR. This does not change your public price or seller proceeds.</p>}
      {row.listing_fee_status === "free_reserved" && <p className="helper">Your first-free eligible listing is reserved. No payment is collected at submission.</p>}
      {row.listing_fee_status === "free_published" && <p className="helper">First eligible listing — free. Your asking price, rental rate, or exchange terms are unchanged.</p>}
      {row.listing_fee_status === "legacy_exempt" && <p className="helper">Published before the listing-fee rollout; no retroactive fee applies.</p>}
      {row.rejection_reason && <p className="error-text">Review feedback: {row.rejection_reason}</p>}
      <div className="wizard-actions">
        {["draft", "rejected", "approved"].includes(row.status) && <button className="btn btn-secondary" disabled={busyId !== null} onClick={() => setEditing(row)}>{row.status === "approved" ? "Edit listing" : "Edit details & resubmit"}</button>}
        {row.status === "draft" && <button className="btn btn-primary" disabled={busyId !== null} onClick={() => setEditing(row)}>Review fee & submit</button>}
        {row.status === "awaiting_payment" && row.listing_fee_status === "fee_due" && <button className="btn btn-primary" disabled={busyId !== null} onClick={() => void pay(row.id)}>{busyId === row.id ? "Starting secure checkout…" : `Pay Listing Fee · ${formatLkrAmount(row.listing_fee_amount)}`}</button>}
        {["pending", "awaiting_payment"].includes(row.status) && <button className="btn btn-secondary" disabled={busyId !== null} onClick={() => void withdraw(row.id)}>{busyId === row.id ? "Withdrawing…" : "Withdraw before publication"}</button>}
      </div>
    </article>)}
  </section>;
}

function BrowseFilterDrawer({
  type,
  category,
  sort,
  categories,
  resultCount,
  isLoading,
  hasChanges,
  onType,
  onCategory,
  onSort,
  onReset,
  onClose,
}: {
  type: string;
  category: string;
  sort: BrowseSort;
  categories: CategoryRecord[] | null;
  resultCount: number;
  isLoading: boolean;
  hasChanges: boolean;
  onType: (value: string) => void;
  onCategory: (value: string) => void;
  onSort: (value: BrowseSort) => void;
  onReset: () => void;
  onClose: () => void;
}) {
  const dialogRef = useDialogInteraction(onClose, false);
  return <div className="browse-filter-backdrop" data-testid="browse-filter-backdrop" onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <aside ref={dialogRef} tabIndex={-1} id="browse-filter-drawer" className="browse-filter-drawer" role="dialog" aria-modal="true" aria-labelledby="browse-filters-title" aria-describedby="browse-filters-description">
      <header className="browse-filter-header">
        <div>
          <p className="eyebrow">Refine your search</p>
          <h2 id="browse-filters-title">Filters</h2>
        </div>
        <button type="button" className="browse-filter-close" onClick={onClose} aria-label="Close filters"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg></button>
      </header>
      <p id="browse-filters-description" className="browse-filter-description">Choose a listing type, category, or sort order.</p>
      <div className="browse-filter-fields">
        <label>Listing type
          <select value={type} onChange={event => onType(event.target.value)}>
            <option value="all">All types</option>
            {LISTING_TYPES.map(listingType => <option key={listingType} value={listingType}>{LISTING_TYPE_LABELS[listingType]}</option>)}
          </select>
        </label>
        <label>Category
          <select value={category} onChange={event => onCategory(event.target.value)}>
            <option>All categories</option>
            {categories?.map(item => <option key={item.id}>{item.name}</option>)}
          </select>
        </label>
        <label>Sort by
          <select value={sort} onChange={event => onSort(event.target.value as BrowseSort)}>
            <option value="newest">Newest first</option>
            <option value="price_asc">Price: low to high</option>
            <option value="price_desc">Price: high to low</option>
          </select>
        </label>
      </div>
      <footer className="browse-filter-footer">
        <button type="button" className="btn btn-secondary" onClick={onReset} disabled={!hasChanges}>Clear all</button>
        <button type="button" className="btn btn-primary" onClick={onClose}>
          {isLoading ? "Updating results…" : `Show ${resultCount} ${resultCount === 1 ? "result" : "results"}`}
        </button>
      </footer>
    </aside>
  </div>;
}

export function LiveBrowse({ openItem, initialType = "All", initialCategory = "All categories", initialSearch = "", compact = false }: { openItem: (id: string) => void; initialType?: string; initialCategory?: string; initialSearch?: string; compact?: boolean }) {
  const [search, setSearch] = useState(initialSearch);
  const [type, setType] = useState(initialType === "Buy" ? "sell" : initialType.toLowerCase());
  const [category, setCategory] = useState(initialCategory);
  const [sort, setSort] = useState<BrowseSort>("newest");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<BrowseResult | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState(0);
  const [categories, setCategories] = useState<CategoryRecord[] | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const activeFilterCount = Number(Boolean(search.trim())) + Number(type !== "all") + Number(category !== "All categories");
  const hasBrowseChanges = activeFilterCount > 0 || sort !== "newest";
  const resetFilters = () => {
    setSearch("");
    setType("all");
    setCategory("All categories");
    setSort("newest");
    setPage(1);
  };
  useEffect(() => { let active = true; void safeServiceCall(() => marketplace.fetchCategories()).then(r => { if (active) { if (r.error) { setError(r.error.message); setLoading(false); } else setCategories(r.data); } }); return () => { active = false; }; }, [version]);
  useEffect(() => { if (!categories) return; let active = true; setLoading(true); const timer = window.setTimeout(() => { void safeServiceCall(() => marketplace.fetchApprovedListings({ search, type: type as "all" | ListingDraftInput["listingType"], categoryId: categories.find(c => c.name === category)?.id, sort, page, pageSize: compact ? 4 : 12 })).then(r => { if (!active) return; setResult(r.data); setError(r.error?.message ?? ""); setLoading(false); }); }, 200); return () => { active = false; window.clearTimeout(timer); }; }, [search, type, category, sort, page, compact, version, categories]);
  return <>
    <section className={compact ? "" : "section browse-page"}>
      {!compact && <>
        <div className="browse-page-heading">
          <p className="eyebrow">Discover what your campus community has to offer</p>
          <h1>Browse the marketplace</h1>
        </div>
        <div className="browse-toolbar">
          <label className="browse-search-control">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4.5 4.5" /></svg>
            <span className="sr-only">Search listings</span>
            <input type="search" value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} placeholder="Search listings" autoComplete="off" />
          </label>
          <button type="button" className={`browse-filter-trigger${activeFilterCount ? " has-active-filters" : ""}`} onClick={() => setFiltersOpen(true)} aria-haspopup="dialog" aria-expanded={filtersOpen} aria-controls="browse-filter-drawer">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16l-6.2 7.1v5.4l-3.6 1.8v-7.2L4 5Z" /></svg>
            <span>Filters</span>
            {activeFilterCount > 0 && <span className="browse-filter-count" aria-label={`${activeFilterCount} active`}>{activeFilterCount}</span>}
          </button>
        </div>
      </>}
      {error && <ErrorBlock message={error} onRetry={() => setVersion(v => v + 1)} />}
      {loading ? <LoadingBlock /> : result && <>
        {result.photoError && <ErrorBlock message={result.photoError.message} onRetry={() => setVersion(v => v + 1)} />}
        {!compact && <div className="browse-results-bar"><span>{result.total} {result.total === 1 ? "listing" : "listings"}</span>{activeFilterCount > 0 && <button type="button" onClick={resetFilters}>Clear search &amp; filters</button>}</div>}
        {!result.listings.length && <div className="browse-empty-state"><p>No approved listings match your search.</p>{!compact && activeFilterCount > 0 && <button type="button" className="text-link" onClick={resetFilters}>Clear search &amp; filters</button>}</div>}
        <div className="listing-grid">{result.listings.map(item => <MarketplaceCard key={item.id} item={item} openItem={openItem} />)}</div>
        {!compact && <div className="wizard-actions"><button className="btn btn-secondary" disabled={page === 1} onClick={() => setPage(p => p - 1)}>Previous</button><span>Page {page} · {result.total} results</span><button className="btn btn-secondary" disabled={page * result.pageSize >= result.total} onClick={() => setPage(p => p + 1)}>Next</button></div>}
      </>}
    </section>
    {!compact && filtersOpen && <BrowseFilterDrawer
      type={type}
      category={category}
      sort={sort}
      categories={categories}
      resultCount={result?.total ?? 0}
      isLoading={loading}
      hasChanges={hasBrowseChanges}
      onType={value => { setType(value); setPage(1); }}
      onCategory={value => { setCategory(value); setPage(1); }}
      onSort={value => { setSort(value); setPage(1); }}
      onReset={resetFilters}
      onClose={() => setFiltersOpen(false)}
    />}
  </>;
}

export function LiveDetail({ id, back, onLogin = back }: { id: string; back: () => void; onLogin?: () => void }) {
  const [item, setItem] = useState<ListingSummary | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState(0);
  useEffect(() => { let active = true; setLoading(true); void safeServiceCall(() => marketplace.fetchListingById(id)).then(r => { if (!active) return; setItem(r.data?.listing ?? null); setError(r.error?.message ?? r.data?.photoError?.message ?? ""); setLoading(false); }); return () => { active = false; }; }, [id, version]);
  return <main className="section"><button className="back-link" onClick={back}>← Back to listings</button>{loading ? <LoadingBlock /> : <>{error && <ErrorBlock message={error} onRetry={() => setVersion(v => v + 1)} />}{item && <div className="panel"><h1>{item.title}</h1><div className="review-images">{item.photos.map(p => <img key={p.id} src={p.url} alt={item.title} />)}</div><h2>{formatPrice(item)}</h2><p>{item.typeLabel} · {item.categoryName} · {item.condition} · {item.location}</p><p style={{ whiteSpace: "pre-wrap" }}>{item.description}</p>{item.guaranteeOptions.map(g => <p key={g}>{g}</p>)}<WishlistButton listingId={item.id} onLogin={onLogin} /><RequestEntry listing={item} onLogin={onLogin} /><ListingCommunity id={item.id} title={item.title} sellerId={item.sellerId} onLogin={onLogin} /></div>}</>}</main>;
}

export function LiveAdminListings() {
  const [userId, setUserId] = useState<string | null>(null);
  useEffect(() => { let active = true; void supabase.auth.getUser().then(({ data }) => { if (active) setUserId(data.user?.id ?? null); }); return () => { active = false; }; }, []);
  return <AdminPendingQueue service={moderation} currentUserId={userId} />;
}
