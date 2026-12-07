/**
 * Listing create / photo upload service (Dulakmi, Day 1).
 *
 * Every function returns a ServiceResult. Nothing here reports success unless
 * the database or Storage confirmed it.
 *
 * Rules enforced (docs/day1/contracts.md):
 *   - the seller id is the authenticated user, never a client value;
 *   - rent / sell need a price above zero, donate is 0, exchange is optional
 *     and never negative; rent always uses the "day" price period;
 *   - at most 3 photos, JPG or PNG, 8 MB each;
 *   - photos go to the private `listing-review` bucket under
 *     userId/listingId/fileName and a listing_images row is saved for each;
 *   - a listing only becomes pending after the listing and its photos are
 *     saved; a failed upload is cleaned up and reported, never hidden.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_RENTAL_GUARANTEES, MAX_CUSTOM_GUARANTEE_OPTIONS, MAX_RENTAL_GUARANTEE_OPTIONS } from "../lib/guarantees";
import { fetchSignedPhotos, type SignedPhotos } from "./photos";
import { fail, ok, toServiceError, type PartialResult, type ServiceError, type ServiceResult } from "./types";

export const LISTING_TYPES = ["rent", "sell", "exchange", "donate"] as const;
export type ListingType = (typeof LISTING_TYPES)[number];

export const LISTING_STATUSES = ["draft", "pending", "approved", "awaiting_payment", "rejected", "deactivated", "transferred"] as const;
export type ListingStatus = (typeof LISTING_STATUSES)[number];

export const LISTING_FEE_STATUSES = ["unsubmitted", "free_reserved", "free_published", "fee_due", "paid", "donation", "legacy_exempt"] as const;
export type ListingFeeStatus = (typeof LISTING_FEE_STATUSES)[number];

export const LISTING_TYPE_LABELS: Record<ListingType, string> = {
  rent: "Rent",
  sell: "Sell",
  exchange: "Exchange",
  donate: "Donate",
};

export const LISTING_STATUS_LABELS: Record<ListingStatus, string> = {
  draft: "Draft",
  pending: "Pending review",
  approved: "Published",
  awaiting_payment: "Approved — Awaiting Payment",
  rejected: "Changes requested",
  deactivated: "Deactivated",
  /** Terminal: the item was sold, exchanged or donated through a completed request. */
  transferred: "Transferred",
};

export const MAX_PHOTOS = 3;
export const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
export const ALLOWED_PHOTO_TYPES = ["image/jpeg", "image/png"] as const;
export const PHOTO_BUCKET = "listing-review";
export const RENT_PRICE_PERIOD = "day";
export const MAX_GUARANTEES = MAX_RENTAL_GUARANTEE_OPTIONS;
export const MAX_PRICE = 99_999_999.99;
/** Matches the listings_pickup_location_length check on the server. */
export const MAX_PICKUP_LOCATION = 200;

export type ListingInputLimits = {
  maxListingPhotos: number;
  maxPhotoBytes: number;
  maxTitleChars: number;
  maxDescriptionChars: number;
  maxPrice: number;
  maxGuaranteeOptions: number;
};

export const DEFAULT_LISTING_INPUT_LIMITS: ListingInputLimits = {
  maxListingPhotos: MAX_PHOTOS,
  maxPhotoBytes: MAX_PHOTO_BYTES,
  maxTitleChars: 120,
  maxDescriptionChars: 2000,
  maxPrice: MAX_PRICE,
  maxGuaranteeOptions: MAX_GUARANTEES,
};

export const LISTING_LOCATIONS = [
  "CINEC Campus",
  "Malabe",
  "CINEC Hostel",
  "Millennium Junction",
  "Other",
] as const;

export const LISTING_CONDITIONS = ["New", "Like new", "Good", "Fair"] as const;

export type ListingRecord = {
  id: string;
  seller_id: string;
  title: string;
  description: string | null;
  category_id: number | null;
  listing_type: ListingType;
  price: number | null;
  price_period: string | null;
  /** Owner-estimated LKR value; used only as the exchange fee basis. */
  estimated_item_value: number | null;
  /** Separate Vikka publication fee; never deducted from the listed price. */
  listing_fee_amount: number;
  listing_fee_basis: number | null;
  listing_fee_currency: "LKR";
  listing_fee_status: ListingFeeStatus;
  listing_fee_policy_version: number;
  listing_fee_revision: number;
  listing_fee_confirmed_at: string | null;
  listing_fee_paid_at: string | null;
  location: string;
  condition: string | null;
  status: ListingStatus;
  rejection_reason: string | null;
  deactivated_at: string | null;
  guarantee_options: string[];
  /** False on listings created before owners could edit/remove the prefilled suggestions. */
  guarantee_options_explicit?: boolean;
  /** Where the owner meets the other participant to hand over; never a home address. */
  pickup_location: string | null;
  created_at: string;
  updated_at: string;
};

export type ListingImageRecord = {
  id: string;
  listing_id: string;
  storage_path: string;
  sort_order: number;
  created_at: string;
};

export type ListingDraftInput = {
  listingType: ListingType;
  title: string;
  description: string;
  categoryId: number | null;
  location: string;
  condition: string;
  /** Asking price or daily rental rate; for exchange this is only optional party-agreed cash. */
  price: number | null;
  /** Required positive estimate for an exchange; separate from its optional cash amount. */
  estimatedItemValue?: number | null;
  guaranteeOptions: string[];
  /**
   * Where the owner meets the other participant to hand over the item.
   * Optional; chosen by the owner, never a home address. Not part of the
   * request terms: editing it does not send the listing back for review.
   */
  pickupLocation?: string | null;
};

export type ListingFeeQuote = {
  feeAmount: number;
  feeBasis: number | null;
  currency: "LKR";
  ratePercent: number;
  benefit: "first_free" | "fee_due" | "donation";
  message: string;
};

export type ListingField =
  | "title"
  | "description"
  | "categoryId"
  | "location"
  | "condition"
  | "price"
  | "estimatedItemValue"
  | "guaranteeOptions"
  | "pickupLocation";

export type ListingValidationErrors = Partial<Record<ListingField, string>>;
export type ListingValidationRules = { requiresCondition?: boolean };

/** Parses the price typed by the seller into the value the database expects. */
export function parsePrice(
  listingType: ListingType,
  raw: string,
  maxPrice = MAX_PRICE,
): { price: number | null; error?: string } {
  if (listingType === "donate") return { price: 0 };

  const text = raw.trim();
  if (text === "") {
    if (listingType === "exchange") return { price: null };
    return {
      price: null,
      error: listingType === "rent" ? "Enter a daily price." : "Enter a sale price.",
    };
  }

  if (!/^\d+(\.\d{1,2})?$/.test(text)) {
    return { price: null, error: "Enter an amount with up to two decimals." };
  }

  const value = Number(text);
  if (!Number.isFinite(value) || value > maxPrice) {
    return { price: null, error: `Enter an amount at or below Rs. ${new Intl.NumberFormat("en-LK", { maximumFractionDigits: 2 }).format(maxPrice)}.` };
  }
  if (listingType !== "exchange" && value <= 0) {
    return { price: null, error: "Enter a price greater than zero." };
  }

  return { price: value };
}

/** Parses the exchange-only owner-estimated item value used for the fee basis. */
export function parseEstimatedItemValue(
  raw: string,
  maxPrice = MAX_PRICE,
): { value: number | null; error?: string } {
  const text = raw.trim();
  if (text === "") return { value: null, error: "Enter an estimated item value in LKR for an exchange." };
  if (!/^\d+(\.\d{1,2})?$/.test(text)) {
    return { value: null, error: "Enter an amount with up to two decimals." };
  }
  const value = Number(text);
  if (!Number.isFinite(value) || value > maxPrice) {
    return { value: null, error: `Enter an amount at or below Rs. ${new Intl.NumberFormat("en-LK", { maximumFractionDigits: 2 }).format(maxPrice)}.` };
  }
  if (value <= 0) return { value: null, error: "Enter an estimated item value greater than zero." };
  return { value };
}

export function validateListingDraft(
  input: ListingDraftInput,
  limits: Partial<ListingInputLimits> = {},
  rules: ListingValidationRules = {},
): ListingValidationErrors {
  const currentLimits = { ...DEFAULT_LISTING_INPUT_LIMITS, ...limits };
  const requiresCondition = rules.requiresCondition !== false;
  const errors: ListingValidationErrors = {};

  const title = input.title.trim();
  if (title.length < 3) errors.title = "Enter a title of at least 3 characters.";
  else if (title.length > currentLimits.maxTitleChars) errors.title = `Title must be ${currentLimits.maxTitleChars} characters or fewer.`;

  const description = input.description.trim();
  if (description.length < 10) errors.description = "Describe the item in at least 10 characters.";
  else if (description.length > currentLimits.maxDescriptionChars) {
    errors.description = `Description must be ${currentLimits.maxDescriptionChars} characters or fewer.`;
  }

  if (!input.categoryId) errors.categoryId = "Select a category.";
  if (!input.location.trim()) errors.location = "Select a general area.";
  if (requiresCondition && !input.condition.trim()) errors.condition = "Select the condition.";

  const price = input.price;
  if (input.listingType === "donate") {
    if (price !== 0) errors.price = "Donations must be free.";
  } else if (input.listingType === "exchange") {
    if (price !== null && (!Number.isFinite(price) || price < 0 || price > currentLimits.maxPrice)) {
      errors.price = "The optional cash amount must be zero or more.";
    }
    if (input.estimatedItemValue === null || input.estimatedItemValue === undefined
      || !Number.isFinite(input.estimatedItemValue)
      || input.estimatedItemValue <= 0
      || input.estimatedItemValue > currentLimits.maxPrice) {
      errors.estimatedItemValue = "Enter an estimated item value greater than zero for the listing-fee calculation.";
    }
  } else if (price === null || !Number.isFinite(price) || price <= 0 || price > currentLimits.maxPrice) {
    errors.price = "Enter a price greater than zero.";
  }

  const guarantees = input.guaranteeOptions.map((option) => option.trim()).filter(Boolean);
  const customGuarantees = guarantees.filter((option) => !DEFAULT_RENTAL_GUARANTEES.includes(option as (typeof DEFAULT_RENTAL_GUARANTEES)[number]));
  if (guarantees.length > currentLimits.maxGuaranteeOptions) {
    errors.guaranteeOptions = `Offer at most ${currentLimits.maxGuaranteeOptions} guarantee options in total.`;
  } else if (customGuarantees.length > MAX_CUSTOM_GUARANTEE_OPTIONS) {
    errors.guaranteeOptions = `Add at most ${MAX_CUSTOM_GUARANTEE_OPTIONS} custom guarantee options.`;
  } else if (guarantees.some((option) => option.length > 120)) {
    errors.guaranteeOptions = "Each guarantee option must be 120 characters or fewer.";
  }

  const pickup = (input.pickupLocation ?? "").trim();
  if (pickup.length > MAX_PICKUP_LOCATION) {
    errors.pickupLocation = `The pickup location must be ${MAX_PICKUP_LOCATION} characters or fewer.`;
  }

  return errors;
}

export function hasValidationErrors(errors: ListingValidationErrors): boolean {
  return Object.keys(errors).length > 0;
}

/**
 * Converts a database error from a listing write. Messages written by the
 * listing triggers are safe to show; a raw row-level security message is
 * replaced, because it only says that a policy refused the row.
 */
export function toListingError(error: unknown, fallback: string, denied: string): ServiceError {
  const raw = error as { code?: string; message?: string } | null;
  const message = raw?.message ?? "";
  const ownRule = ["42501", "22023", "23503", "23514", "23505", "P0002"].includes(raw?.code ?? "")
    && !/row-level security/i.test(message);

  if (ownRule && message) {
    return { code: raw?.code === "42501" ? "permission_denied" : "invalid", message, cause: error };
  }
  return toServiceError(error, fallback, denied);
}

/** Returns a message for one file, or null when the file is acceptable. */
export function checkPhotoFile(file: File, maxPhotoBytes = MAX_PHOTO_BYTES): string | null {
  if (!(ALLOWED_PHOTO_TYPES as readonly string[]).includes(file.type)) {
    return "Only JPG and PNG photos are allowed.";
  }
  if (file.size <= 0) return "This file is empty.";
  if (file.size > maxPhotoBytes) return `Each photo must be ${maxPhotoBytes / (1024 * 1024)} MB or smaller.`;
  return null;
}

/** Checks a selection of new files against the files already chosen. */
export function checkPhotoSelection(
  files: File[],
  existingCount = 0,
  maxPhotos = MAX_PHOTOS,
  maxPhotoBytes = MAX_PHOTO_BYTES,
): string | null {
  if (existingCount + files.length > maxPhotos) {
    return `A listing can have at most ${maxPhotos} photos.`;
  }
  for (const file of files) {
    const problem = checkPhotoFile(file, maxPhotoBytes);
    if (problem) return `${file.name}: ${problem}`;
  }
  return null;
}

/** Reads the file signature so a renamed file is still rejected. */
export async function detectImageType(file: File): Promise<"image/jpeg" | "image/png" | null> {
  const header = new Uint8Array(await file.slice(0, 8).arrayBuffer());

  if (header.length >= 3 && header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    header.length >= 8 &&
    header[0] === 0x89 &&
    header[1] === 0x50 &&
    header[2] === 0x4e &&
    header[3] === 0x47 &&
    header[4] === 0x0d &&
    header[5] === 0x0a &&
    header[6] === 0x1a &&
    header[7] === 0x0a
  ) {
    return "image/png";
  }
  return null;
}

/** Builds the storage path: userId/listingId/fileName. */
export function buildPhotoPath(
  userId: string,
  listingId: string,
  file: File,
  index: number,
  now = Date.now(),
): string {
  const extension = file.type === "image/png" ? "png" : "jpg";
  const base =
    file.name
      .replace(/\.[^.]+$/, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "photo";

  return `${userId}/${listingId}/${now}-${index + 1}-${base}.${extension}`;
}

function toListingRow(input: ListingDraftInput, sellerId: string) {
  return {
    seller_id: sellerId,
    title: input.title.trim(),
    description: input.description.trim(),
    category_id: input.categoryId,
    listing_type: input.listingType,
    price: input.price,
    price_period: input.listingType === "rent" ? RENT_PRICE_PERIOD : null,
    estimated_item_value: input.listingType === "exchange" ? input.estimatedItemValue ?? null : null,
    location: input.location.trim(),
    condition: input.condition.trim(),
    guarantee_options: input.guaranteeOptions.map((option) => option.trim()).filter(Boolean),
    guarantee_options_explicit: true,
    // Not part of the re-review trigger: editing it keeps an approved listing
    // published, and does not invalidate requests that were already sent.
    pickup_location: (input.pickupLocation ?? "").trim() || null,
  };
}

export function createListingsService(client: SupabaseClient) {
  const currentUser = async () => {
    const { data, error } = await client.auth.getUser();
    if (error || !data.user) return null;
    return data.user;
  };

  /** Creates a draft listing owned by the logged-in user. */
  async function createDraftListing(
    input: ListingDraftInput,
    limits: Partial<ListingInputLimits> = {},
    rules: ListingValidationRules = {},
  ): Promise<ServiceResult<ListingRecord>> {
    const errors = validateListingDraft(input, limits, rules);
    if (hasValidationErrors(errors)) {
      return fail({ code: "validation", message: "Please fix the highlighted fields.", fields: errors });
    }

    try {
      const user = await currentUser();
      if (!user) return fail({ code: "not_authenticated", message: "Please log in to post a listing." });

      const { data, error } = await client
        .from("listings")
        .insert({ ...toListingRow(input, user.id), status: "draft" })
        .select("*")
        .single();

      if (error) {
        return fail(
          toServiceError(
            error,
            "The listing could not be saved. Please check the details and try again.",
            "You do not have permission to create this listing.",
          ),
        );
      }

      return ok(data as ListingRecord);
    } catch (error) {
      return fail(toServiceError(error, "The listing could not be saved. Please try again."));
    }
  }

  /**
   * Updates one of the seller's own listings. The database decides which
   * status changes are allowed: an edit of a published listing returns it to
   * review, and the owner can never publish or reject a listing.
   */
  async function updateOwnListing(
    listingId: string,
    input: ListingDraftInput,
    limits: Partial<ListingInputLimits> = {},
    rules: ListingValidationRules = {},
  ): Promise<ServiceResult<ListingRecord>> {
    const errors = validateListingDraft(input, limits, rules);
    if (hasValidationErrors(errors)) {
      return fail({ code: "validation", message: "Please fix the highlighted fields.", fields: errors });
    }

    try {
      const user = await currentUser();
      if (!user) return fail({ code: "not_authenticated", message: "Please log in to edit a listing." });

      const { data, error } = await client
        .from("listings")
        .update(toListingRow(input, user.id))
        .eq("id", listingId)
        .eq("seller_id", user.id)
        .select("*")
        .single();

      if (error) {
        return fail(
          toListingError(
            error,
            "The listing could not be updated.",
            "You can only edit your own listing.",
          ),
        );
      }

      return ok(data as ListingRecord);
    } catch (error) {
      return fail(toServiceError(error, "The listing could not be updated. Please try again."));
    }
  }

  /**
   * Uploads photos for a listing and saves one listing_images row per photo.
   * If any file fails, everything this call uploaded is removed again so the
   * seller can retry without duplicates.
   */
  async function uploadListingPhotos(
    listingId: string,
    files: File[],
    limits: Partial<ListingInputLimits> = {},
  ): Promise<ServiceResult<ListingImageRecord[]>> {
    if (files.length === 0) return ok([]);
    const currentLimits = { ...DEFAULT_LISTING_INPUT_LIMITS, ...limits };

    try {
      const user = await currentUser();
      if (!user) return fail({ code: "not_authenticated", message: "Please log in to upload photos." });

      const { data: existing, error: existingError } = await client
        .from("listing_images")
        .select("id")
        .eq("listing_id", listingId);

      if (existingError) {
        return fail(toServiceError(existingError, "Could not check the photos already on this listing."));
      }

      const existingCount = existing?.length ?? 0;
      const selectionProblem = checkPhotoSelection(files, existingCount, currentLimits.maxListingPhotos, currentLimits.maxPhotoBytes);
      if (selectionProblem) {
        return fail({ code: "invalid_photo", message: selectionProblem });
      }

      for (const file of files) {
        const signature = await detectImageType(file);
        if (!signature || signature !== file.type) {
          return fail({
            code: "invalid_photo",
            message: `${file.name} is not a real JPG or PNG image.`,
          });
        }
      }

      const uploadedPaths: string[] = [];
      const insertedIds: string[] = [];
      const saved: ListingImageRecord[] = [];
      const startedAt = Date.now();

      const cleanup = async () => {
        if (insertedIds.length > 0) {
          await client.from("listing_images").delete().in("id", insertedIds);
        }
        if (uploadedPaths.length > 0) {
          await client.storage.from(PHOTO_BUCKET).remove(uploadedPaths);
        }
      };

      for (let index = 0; index < files.length; index++) {
        const file = files[index];
        const path = buildPhotoPath(user.id, listingId, file, index, startedAt);

        const { error: uploadError } = await client.storage
          .from(PHOTO_BUCKET)
          .upload(path, file, { upsert: false, contentType: file.type });

        if (uploadError) {
          await cleanup();
          return fail({
            code: "upload_failed",
            message: `Photo "${file.name}" could not be uploaded: ${uploadError.message}`,
            cause: uploadError,
            retryable: true,
          });
        }
        uploadedPaths.push(path);

        const { data: image, error: imageError } = await client
          .from("listing_images")
          .insert({
            listing_id: listingId,
            storage_path: path,
            sort_order: existingCount + index,
          })
          .select("*")
          .single();

        if (imageError || !image) {
          await cleanup();
          return fail({
            code: "upload_failed",
            message: `Photo "${file.name}" was uploaded but could not be saved: ${imageError?.message ?? "unknown error"}`,
            cause: imageError,
            retryable: true,
          });
        }

        insertedIds.push((image as ListingImageRecord).id);
        saved.push(image as ListingImageRecord);
      }

      return ok(saved);
    } catch (error) {
      return fail(toServiceError(error, "The photos could not be uploaded. Please try again."));
    }
  }

  /** Server-computed fee quote. The form displays this exact quote before submission. */
  async function fetchListingFeeQuote(
    input: Pick<ListingDraftInput, "listingType" | "price" | "estimatedItemValue">,
    listingId?: string,
  ): Promise<ServiceResult<ListingFeeQuote>> {
    try {
      const user = await currentUser();
      if (!user) return fail({ code: "not_authenticated", message: "Please log in to check the listing fee." });
      const { data, error } = await client.rpc("get_listing_fee_quote", {
        p_listing_type: input.listingType,
        p_price: input.price,
        p_estimated_item_value: input.listingType === "exchange" ? input.estimatedItemValue ?? null : null,
        p_listing_id: listingId ?? null,
      });
      if (error) return fail(toServiceError(error, "The listing fee could not be checked."));
      const row = data as Record<string, unknown>;
      const feeAmount = Number(row.fee_amount);
      const feeBasis = row.fee_basis == null ? null : Number(row.fee_basis);
      if (!Number.isFinite(feeAmount) || (feeBasis !== null && !Number.isFinite(feeBasis))) {
        return fail({ code: "invalid_response", message: "The server returned an invalid listing-fee quote." });
      }
      return ok({
        feeAmount,
        feeBasis,
        currency: "LKR",
        ratePercent: Number(row.rate_percent ?? 0),
        benefit: row.benefit === "donation" || row.benefit === "first_free" ? row.benefit : "fee_due",
        message: String(row.message ?? "Review the listing fee before submitting."),
      });
    } catch (error) {
      return fail(toServiceError(error, "The listing fee could not be checked. Please try again."));
    }
  }

  /** Submits only through the RPC that verifies the owner's quoted fee and reserves the first-free benefit. */
  async function submitListingForReview(
    listingId: string,
    quote?: ListingFeeQuote,
  ): Promise<ServiceResult<ListingRecord>> {
    try {
      const user = await currentUser();
      if (!user) return fail({ code: "not_authenticated", message: "Please log in to submit a listing." });
      const { data, error } = await client.rpc("submit_listing_for_review", {
        p_listing_id: listingId,
        p_confirmed_fee_amount: quote?.feeAmount ?? 0,
        p_confirmed_fee_basis: quote?.feeBasis ?? null,
      });
      if (error) return fail(toListingError(error, "The listing could not be sent for review.", "You can only submit your own listing."));
      const { data: own, error: ownError } = await client
        .from("listings")
        .select("*")
        .eq("id", listingId)
        .eq("seller_id", user.id)
        .single();
      if (ownError) return fail(toServiceError(ownError, "The submitted listing could not be reloaded."));
      return ok(own as ListingRecord);
    } catch (error) {
      return fail(toServiceError(error, "The listing could not be sent for review. Please try again."));
    }
  }

  /** The owner may withdraw before publication; a reserved first-free benefit is released by the database. */
  async function withdrawListing(listingId: string): Promise<ServiceResult<null>> {
    try {
      const { error } = await client.rpc("withdraw_listing_for_review", { p_listing_id: listingId });
      if (error) return fail(toListingError(error, "The listing could not be withdrawn.", "You can only withdraw your own listing."));
      return ok(null);
    } catch (error) {
      return fail(toServiceError(error, "The listing could not be withdrawn. Please try again."));
    }
  }

  /** Start (or safely retry) the provider checkout. The backend refuses when no provider is configured. */
  async function createListingFeeCheckout(listingId: string): Promise<ServiceResult<{ checkoutUrl: string }>> {
    try {
      const { data, error } = await client.functions.invoke<{ checkoutUrl?: string; code?: string; message?: string }>(
        "listing-fee-checkout",
        { body: { listingId } },
      );
      if (error) {
        const response = (error as { context?: Response }).context;
        if (response) {
          try {
            const body = await response.clone().json() as { code?: string; message?: string };
            return fail({ code: body.code ?? "payment_unavailable", message: body.message ?? "Payment could not be started.", retryable: true, cause: error });
          } catch { /* Use the generic network/service error below. */ }
        }
        return fail(toServiceError(error, "Payment could not be started. Your listing remains private."));
      }
      if (!data?.checkoutUrl) {
        return fail({ code: data?.code ?? "payment_unavailable", message: data?.message ?? "Payment could not be started. Your listing remains private.", retryable: true });
      }
      return ok({ checkoutUrl: data.checkoutUrl });
    } catch (error) {
      return fail(toServiceError(error, "Payment could not be started. Your listing remains private. Please try again."));
    }
  }

  /**
   * Moves an own listing between the statuses the owner controls. The
   * database refuses every other change.
   */
  async function setListingStatus(
    listingId: string,
    status: "deactivated",
  ): Promise<ServiceResult<ListingRecord>> {
    try {
      const user = await currentUser();
      if (!user) return fail({ code: "not_authenticated", message: "Please log in to change a listing." });

      const { data, error } = await client
        .from("listings")
        .update({ status })
        .eq("id", listingId)
        .eq("seller_id", user.id)
        .select("*")
        .single();

      if (error) {
        return fail(
          toListingError(
            error,
            "The listing could not be updated.",
            "You can only change your own listing.",
          ),
        );
      }

      return ok(data as ListingRecord);
    } catch (error) {
      return fail(toServiceError(error, "The listing could not be updated. Please try again."));
    }
  }

  /**
   * Deletes an own listing. The database refuses when the listing has any
   * request or moderation history; the caller shows that reason.
   */
  async function deleteListing(listingId: string): Promise<ServiceResult<null>> {
    try {
      const user = await currentUser();
      if (!user) return fail({ code: "not_authenticated", message: "Please log in to delete a listing." });

      const { data, error } = await client
        .from("listings")
        .delete()
        .eq("id", listingId)
        .eq("seller_id", user.id)
        .select("id");

      if (error) {
        return fail(
          toListingError(
            error,
            "The listing could not be deleted.",
            "You can only delete your own listing.",
          ),
        );
      }
      if (!data || data.length === 0) {
        return fail({
          code: "permission_denied",
          message: "This listing cannot be deleted. It may already be published or belong to someone else.",
        });
      }

      return ok(null);
    } catch (error) {
      return fail(toServiceError(error, "The listing could not be deleted. Please try again."));
    }
  }

  /**
   * Removes one photo from an own listing: the image row first, then the
   * stored object. `storageRemoved` is false when the row is gone but the
   * stored file could not be deleted; the file is then not shown to anyone.
   */
  async function removeListingPhoto(
    listingId: string,
    imageId: string,
    storagePath: string,
  ): Promise<ServiceResult<{ storageRemoved: boolean }>> {
    try {
      const user = await currentUser();
      if (!user) return fail({ code: "not_authenticated", message: "Please log in to remove a photo." });

      const { data, error } = await client
        .from("listing_images")
        .delete()
        .eq("id", imageId)
        .eq("listing_id", listingId)
        .select("id");

      if (error) {
        return fail(
          toListingError(
            error,
            "The photo could not be removed.",
            "You can only remove photos from your own listing.",
          ),
        );
      }
      if (!data || data.length === 0) {
        return fail({ code: "not_found", message: "This photo is no longer on the listing." });
      }

      const { error: storageError } = await client.storage.from(PHOTO_BUCKET).remove([storagePath]);
      return ok({ storageRemoved: !storageError });
    } catch (error) {
      return fail(toServiceError(error, "The photo could not be removed. Please try again."));
    }
  }

  /** One of the seller's own listings with its image rows. */
  async function fetchOwnListing(
    listingId: string,
  ): Promise<ServiceResult<{ listing: ListingRecord; images: ListingImageRecord[] }>> {
    try {
      const user = await currentUser();
      if (!user) return fail({ code: "not_authenticated", message: "Please log in to edit a listing." });

      const { data, error } = await client
        .from("listings")
        .select("*")
        .eq("id", listingId)
        .eq("seller_id", user.id)
        .maybeSingle();

      if (error) return fail(toServiceError(error, "This listing could not be loaded."));
      if (!data) {
        return fail({ code: "not_found", message: "This listing is not available for editing." });
      }

      const { data: images, error: imageError } = await client
        .from("listing_images")
        .select("*")
        .eq("listing_id", listingId)
        .order("sort_order", { ascending: true });

      if (imageError) return fail(toServiceError(imageError, "The photos of this listing could not be loaded."));

      return ok({ listing: data as ListingRecord, images: (images ?? []) as ListingImageRecord[] });
    } catch (error) {
      return fail(toServiceError(error, "This listing could not be loaded. Please try again."));
    }
  }

  /** The seller's own listings with their image rows, newest first. */
  async function fetchOwnListings(): Promise<
    ServiceResult<{ listings: ListingRecord[]; images: ListingImageRecord[] }>
  > {
    try {
      const user = await currentUser();
      if (!user) return fail({ code: "not_authenticated", message: "Please log in to see your listings." });

      const { data: listings, error } = await client
        .from("listings")
        .select("*")
        .eq("seller_id", user.id)
        .order("created_at", { ascending: false });

      if (error) return fail(toServiceError(error, "Your listings could not be loaded."));

      const ids = (listings ?? []).map((listing) => (listing as ListingRecord).id);
      let images: ListingImageRecord[] = [];

      if (ids.length > 0) {
        const { data: imageRows, error: imageError } = await client
          .from("listing_images")
          .select("*")
          .in("listing_id", ids)
          .order("sort_order", { ascending: true });

        if (imageError) return fail(toServiceError(imageError, "Your listing photos could not be loaded."));
        images = (imageRows ?? []) as ListingImageRecord[];
      }

      return ok({ listings: (listings ?? []) as ListingRecord[], images });
    } catch (error) {
      return fail(toServiceError(error, "Your listings could not be loaded. Please try again."));
    }
  }

  /**
   * Short-lived signed links for the seller's own listing photos. The Edge
   * Function checks the caller and only signs what the caller may see.
   *
   * The data is always returned: `data.photos` holds what could be signed and
   * `data.failedListingIds` the listings whose photos need another try.
   */
  async function fetchOwnListingPhotos(listingIds: string[]): Promise<PartialResult<SignedPhotos>> {
    const nothingLoaded: SignedPhotos = { photos: {}, failedListingIds: Array.from(new Set(listingIds)) };
    try {
      const user = await currentUser();
      if (!user) {
        return {
          data: nothingLoaded,
          error: { code: "not_authenticated", message: "Please log in to see your photos." },
        };
      }
      return await fetchSignedPhotos(client, listingIds);
    } catch (error) {
      return {
        data: nothingLoaded,
        error: toServiceError(error, "Your listing photos could not be loaded. Please try again."),
      };
    }
  }

  return {
    createDraftListing,
    updateOwnListing,
    // Kept for the existing callers and tests; same function, clearer name.
    updateDraftListing: updateOwnListing,
    setListingStatus,
    deleteListing,
    removeListingPhoto,
    uploadListingPhotos,
    fetchListingFeeQuote,
    submitListingForReview,
    withdrawListing,
    createListingFeeCheckout,
    fetchOwnListing,
    fetchOwnListings,
    fetchOwnListingPhotos,
  };
}

export type ListingsService = ReturnType<typeof createListingsService>;
