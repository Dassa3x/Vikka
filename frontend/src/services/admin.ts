import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchSignedPhotos, type ListingPhoto } from "./photos";
import { fail, ok, toServiceError, type ServiceResult } from "./types";

export type DashboardCounts = {
  pendingListings: number;
  openReports: number;
  openDisputes: number;
  overdueRentals: number;
};

export type AdminListing = {
  id: string;
  title: string;
  description: string;
  listingType: string;
  price: number | null;
  pricePeriod: string | null;
  location: string;
  condition: string | null;
  categoryName: string | null;
  sellerId: string;
  sellerName: string;
  createdAt?: string;
  hiddenAt?: string;
  hiddenBy?: string;
  hiddenReason?: string;
  photoCount: number;
  photos: ListingPhoto[];
  photosFailed: boolean;
};

export type AdminUser = {
  userId: string;
  fullName: string;
  email: string;
  role: string;
  emailConfirmed: boolean;
  createdAt: string;
  lastSignInAt: string | null;
  suspended: boolean;
  suspensionReason: string | null;
  warningCount: number;
};

export type AdminUserPage = {
  users: AdminUser[];
  totalUsers: number;
};

export type AdminUserProfile = AdminUser & {
  phoneNumber: string | null;
  birthYear: number | null;
  facultyName: string | null;
  cinecIdNumber: string | null;
};

export type AdminUserListing = {
  id: string;
  title: string;
  listingType: string;
  status: string;
  price: number | null;
  pricePeriod: string | null;
  createdAt: string;
  hiddenAt: string | null;
};

export type AdminUserRequest = {
  id: string;
  requestType: string;
  status: string;
  direction: "sent" | "received";
  listingTitle: string;
  counterpartyName: string;
  counterpartyEmail: string;
  createdAt: string;
  decidedAt: string | null;
  startDate: string | null;
  endDate: string | null;
  handedOverAt: string | null;
  completedAt: string | null;
  agreedPrice: number | null;
};

export type AdminUserDetails = {
  profile: AdminUserProfile;
  listings: AdminUserListing[];
  requests: AdminUserRequest[];
};

export type UserModerationAction = {
  id: string;
  userId: string;
  actorId: string;
  actorName: string;
  action: "warning" | "suspended" | "restored";
  reason: string;
  createdAt: string;
};

export type AccountReportStatus = "open" | "resolved" | "dismissed";
export type AccountReportFilter = AccountReportStatus | "all";
export type AccountReport = {
  id: string;
  targetUserId: string;
  targetName: string;
  targetEmail: string;
  reporterId: string;
  reporterName: string;
  reason: string;
  details: string | null;
  status: AccountReportStatus;
  createdAt: string;
  resolvedAt: string | null;
  resolvedBy: string | null;
  resolutionNote: string | null;
};

export type AdminCategory = {
  id: number;
  name: string;
  slug: string;
  isActive: boolean;
  requiresCondition: boolean;
  createdAt: string;
};

export type MarketplaceLimits = {
  maxListingPhotos: number;
  maxPhotoBytes: number;
  maxTitleChars: number;
  maxDescriptionChars: number;
  maxPrice: number;
  maxGuaranteeOptions: number;
};

export type MarketplaceSettings = {
  marketplaceRules: string;
  prohibitedItems: string;
  limits: MarketplaceLimits;
  updatedAt: string;
};

export type MarketplaceSettingsInput = MarketplaceSettings;

export type AuditEntry = {
  id: string;
  actorId: string;
  actorName: string;
  action: string;
  entityType: string;
  entityId: string;
  reason: string;
  metadata: Record<string, unknown>;
  createdAt: string;
};

export type ModerationStatus = {
  suspended: boolean;
  suspension: { reason: string; created_at: string } | null;
  warnings: Array<{ id: string; reason: string; created_at: string }>;
};

export type AdminService = ReturnType<typeof createAdminService>;

function adminError(error: unknown, fallback: string): ServiceResult<never> {
  const service = toServiceError(error, fallback);
  const raw = error as { code?: string; message?: string } | null;
  const known = ["42501", "22023", "23505", "23514", "P0002"].includes(raw?.code ?? "");
  const code = raw?.code;
  return fail({
    ...service,
    code: known
      ? code === "42501" ? "permission_denied"
        : code === "23505" ? "duplicate"
          : code === "P0002" ? "not_found" : "invalid"
      : service.code,
    message: known && raw?.message ? raw.message : service.message,
  });
}

const numeric = (value: unknown, fallback = 0): number => {
  const result = Number(value);
  return Number.isFinite(result) ? result : fallback;
};

const nullableNumeric = (value: unknown): number | null => {
  if (value === null || value === undefined) return null;
  const result = Number(value);
  return Number.isFinite(result) ? result : null;
};

const nullableString = (value: unknown): string | null =>
  value === null || value === undefined ? null : String(value);

function mapAdminUserRow(row: Record<string, unknown>): AdminUser {
  return {
    userId: String(row.user_id),
    fullName: String(row.full_name ?? "Unknown"),
    email: String(row.email ?? ""),
    role: String(row.role ?? "buyer"),
    emailConfirmed: row.email_confirmed === true,
    createdAt: String(row.account_created_at ?? ""),
    lastSignInAt: row.last_sign_in_at == null ? null : String(row.last_sign_in_at),
    suspended: row.suspended === true,
    suspensionReason: row.suspension_reason == null ? null : String(row.suspension_reason),
    warningCount: numeric(row.warning_count),
  };
}

function mapSettings(value: unknown): MarketplaceSettings {
  const row = value as {
    marketplace_rules?: string;
    prohibited_items?: string;
    limits?: Record<string, unknown>;
    updated_at?: string;
  } | null;
  const limits = row?.limits ?? {};
  return {
    marketplaceRules: row?.marketplace_rules ?? "",
    prohibitedItems: row?.prohibited_items ?? "",
    limits: {
      maxListingPhotos: numeric(limits.max_listing_photos, 3),
      maxPhotoBytes: numeric(limits.max_photo_bytes, 8 * 1024 * 1024),
      maxTitleChars: numeric(limits.max_title_chars, 120),
      maxDescriptionChars: numeric(limits.max_description_chars, 2000),
      maxPrice: numeric(limits.max_price, 99_999_999.99),
      maxGuaranteeOptions: numeric(limits.max_guarantee_options, 7),
    },
    updatedAt: row?.updated_at ?? "",
  };
}

export function createAdminService(client: SupabaseClient) {
  async function fetchDashboardCounts(): Promise<ServiceResult<DashboardCounts>> {
    try {
      const { data, error } = await client.rpc("admin_dashboard_counts");
      if (error) return adminError(error, "The dashboard totals could not be loaded.");
      const row = data as Record<string, unknown> | null;
      if (!row) throw new Error("Unconfirmed dashboard response");
      return ok({
        pendingListings: numeric(row.pending_listings),
        openReports: numeric(row.open_reports),
        openDisputes: numeric(row.open_disputes),
        overdueRentals: numeric(row.overdue_rentals),
      });
    } catch (error) {
      return adminError(error, "The dashboard totals could not be loaded. Please try again.");
    }
  }

  async function mapAdminListings(rows: Array<Record<string, unknown>>, hidden = false): Promise<ServiceResult<AdminListing[]>> {
    const ids = rows.map(row => String(row.id ?? "")).filter(Boolean);
    const photoResult = await fetchSignedPhotos(client, ids);
    const failed = new Set(photoResult.data.failedListingIds);
    return ok(rows.map(row => ({
      id: String(row.id),
      title: String(row.title ?? "Listing"),
      description: String(row.description ?? ""),
      listingType: String(row.listing_type ?? ""),
      price: row.price === null || row.price === undefined ? null : numeric(row.price),
      pricePeriod: row.price_period == null ? null : String(row.price_period),
      location: String(row.location ?? ""),
      condition: row.condition == null ? null : String(row.condition),
      categoryName: row.category_name == null ? null : String(row.category_name),
      sellerId: String(row.seller_id ?? ""),
      sellerName: String(row.seller_name ?? "Unknown"),
      createdAt: row.created_at == null ? undefined : String(row.created_at),
      hiddenAt: row.hidden_at == null ? undefined : String(row.hidden_at),
      hiddenBy: row.hidden_by == null ? undefined : String(row.hidden_by),
      hiddenReason: row.hidden_reason == null ? undefined : String(row.hidden_reason),
      photoCount: numeric(row.photo_count),
      photos: photoResult.data.photos[String(row.id)] ?? [],
      photosFailed: failed.has(String(row.id)) || (numeric(row.photo_count) > (photoResult.data.photos[String(row.id)] ?? []).length),
    })));
  }

  async function fetchPublishedListings(): Promise<ServiceResult<AdminListing[]>> {
    try {
      const { data, error } = await client.rpc("admin_list_published_listings");
      if (error) return adminError(error, "Published listings could not be loaded.");
      return mapAdminListings((data ?? []) as Array<Record<string, unknown>>);
    } catch (error) {
      return adminError(error, "Published listings could not be loaded. Please try again.");
    }
  }

  async function fetchHiddenListings(): Promise<ServiceResult<AdminListing[]>> {
    try {
      const { data, error } = await client.rpc("admin_list_hidden_listings");
      if (error) return adminError(error, "Hidden listings could not be loaded.");
      return mapAdminListings((data ?? []) as Array<Record<string, unknown>>, true);
    } catch (error) {
      return adminError(error, "Hidden listings could not be loaded. Please try again.");
    }
  }

  async function hideListing(listingId: string, reason: string): Promise<ServiceResult<true>> {
    const trimmed = reason.trim();
    if (trimmed.length < 3 || trimmed.length > 1000) return fail({ code: "validation", message: "Enter a hide reason of 3–1000 characters." });
    try {
      const { error } = await client.rpc("admin_hide_listing", { p_listing_id: listingId, p_reason: trimmed });
      if (error) return adminError(error, "The listing could not be hidden.");
      return ok(true);
    } catch (error) {
      return adminError(error, "The listing could not be hidden. Please try again.");
    }
  }

  async function restoreHiddenListing(listingId: string, reason: string): Promise<ServiceResult<true>> {
    const trimmed = reason.trim();
    if (trimmed.length < 3 || trimmed.length > 1000) return fail({ code: "validation", message: "Enter a restore reason of 3–1000 characters." });
    try {
      const { error } = await client.rpc("admin_restore_hidden_listing", { p_listing_id: listingId, p_reason: trimmed });
      if (error) return adminError(error, "The listing could not be restored.");
      return ok(true);
    } catch (error) {
      return adminError(error, "The listing could not be restored. Please try again.");
    }
  }

  async function fetchUsersPage(pageSize = 25, offset = 0): Promise<ServiceResult<AdminUserPage>> {
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 50) {
      return fail({ code: "validation", message: "Choose a user-list page size from 1 to 50." });
    }
    if (!Number.isInteger(offset) || offset < 0) {
      return fail({ code: "validation", message: "The user-list offset must be a non-negative whole number." });
    }
    try {
      const { data, error } = await client.rpc("admin_list_users", { p_limit: pageSize, p_offset: offset });
      if (error) return adminError(error, "The user list could not be loaded.");
      const response = data as { total_users?: unknown; users?: unknown } | null;
      if (!response || !Array.isArray(response.users)) throw new Error("Unconfirmed user list response");
      return ok({
        totalUsers: numeric(response.total_users),
        users: response.users.map(row => mapAdminUserRow(row as Record<string, unknown>)),
      });
    } catch (error) {
      return adminError(error, "The user list could not be loaded. Please try again.");
    }
  }

  async function searchUsers(query: string): Promise<ServiceResult<AdminUser[]>> {
    const trimmed = query.trim();
    if (trimmed.length < 2 || trimmed.length > 160) return fail({ code: "validation", message: "Enter at least 2 characters to search users." });
    try {
      const { data, error } = await client.rpc("admin_search_users", { p_query: trimmed });
      if (error) return adminError(error, "Users could not be searched.");
      return ok(((data ?? []) as Array<Record<string, unknown>>).map(mapAdminUserRow));
    } catch (error) {
      return adminError(error, "Users could not be searched. Please try again.");
    }
  }

  async function fetchUserDetails(userId: string): Promise<ServiceResult<AdminUserDetails>> {
    try {
      const { data, error } = await client.rpc("admin_get_user_details", { p_user_id: userId });
      if (error) return adminError(error, "User profile and marketplace history could not be loaded.");
      const response = data as Record<string, unknown> | null;
      const profile = response?.profile as Record<string, unknown> | null;
      if (!profile?.user_id) throw new Error("Unconfirmed user details response");

      const listings = Array.isArray(response?.listings) ? response.listings as Array<Record<string, unknown>> : [];
      const requests = Array.isArray(response?.requests) ? response.requests as Array<Record<string, unknown>> : [];
      return ok({
        profile: {
          userId: String(profile.user_id),
          fullName: String(profile.full_name ?? "Unknown"),
          email: String(profile.email ?? ""),
          role: String(profile.role ?? "buyer"),
          emailConfirmed: profile.email_confirmed === true,
          createdAt: String(profile.account_created_at ?? ""),
          lastSignInAt: nullableString(profile.last_sign_in_at),
          suspended: profile.suspended === true,
          suspensionReason: nullableString(profile.suspension_reason),
          warningCount: numeric(profile.warning_count),
          phoneNumber: nullableString(profile.contact_phone),
          birthYear: nullableNumeric(profile.birth_year),
          facultyName: nullableString(profile.faculty_name),
          cinecIdNumber: nullableString(profile.cinec_id_number),
        },
        listings: listings.map(row => ({
          id: String(row.id ?? ""),
          title: String(row.title ?? "Listing unavailable"),
          listingType: String(row.listing_type ?? "unknown"),
          status: String(row.status ?? "unknown"),
          price: nullableNumeric(row.price),
          pricePeriod: nullableString(row.price_period),
          createdAt: String(row.created_at ?? ""),
          hiddenAt: nullableString(row.hidden_at),
        })),
        requests: requests.map(row => ({
          id: String(row.id ?? ""),
          requestType: String(row.request_type ?? "unknown"),
          status: String(row.status ?? "unknown"),
          direction: row.direction === "received" ? "received" : "sent",
          listingTitle: String(row.listing_title ?? "Listing unavailable"),
          counterpartyName: String(row.counterparty_name ?? "Unknown"),
          counterpartyEmail: String(row.counterparty_email ?? ""),
          createdAt: String(row.created_at ?? ""),
          decidedAt: nullableString(row.decided_at),
          startDate: nullableString(row.start_date),
          endDate: nullableString(row.end_date),
          handedOverAt: nullableString(row.handed_over_at),
          completedAt: nullableString(row.completed_at),
          agreedPrice: nullableNumeric(row.agreed_price),
        })),
      });
    } catch (error) {
      return adminError(error, "User profile and marketplace history could not be loaded. Please try again.");
    }
  }

  async function moderateUser(userId: string, action: "warning" | "suspended" | "restored", reason: string): Promise<ServiceResult<{ id: string; suspended: boolean }>> {
    const trimmed = reason.trim();
    if (trimmed.length < 3 || trimmed.length > 1000) return fail({ code: "validation", message: "Enter a moderation reason of 3–1000 characters." });
    try {
      const { data, error } = await client.rpc("admin_moderate_user", { p_user_id: userId, p_action: action, p_reason: trimmed });
      if (error) return adminError(error, "The account could not be updated.");
      const row = data as { id?: string; suspended?: boolean } | null;
      if (!row?.id) throw new Error("Unconfirmed moderation response");
      return ok({ id: row.id, suspended: row.suspended === true });
    } catch (error) {
      return adminError(error, "The account could not be updated. Please try again.");
    }
  }

  async function fetchUserModerationActions(userId: string): Promise<ServiceResult<UserModerationAction[]>> {
    try {
      const { data, error } = await client.rpc("admin_list_user_moderation_actions", { p_user_id: userId });
      if (error) return adminError(error, "Account moderation history could not be loaded.");
      return ok(((data ?? []) as Array<Record<string, unknown>>).map(row => ({
        id: String(row.id), userId: String(row.user_id), actorId: String(row.actor_id),
        actorName: String(row.actor_name ?? "Unknown"), action: row.action as UserModerationAction["action"],
        reason: String(row.reason ?? ""), createdAt: String(row.created_at ?? ""),
      })));
    } catch (error) {
      return adminError(error, "Account moderation history could not be loaded. Please try again.");
    }
  }

  async function fetchMyModerationStatus(): Promise<ServiceResult<ModerationStatus>> {
    try {
      const { data, error } = await client.rpc("my_moderation_status");
      if (error) return adminError(error, "Account notices could not be loaded.");
      const row = data as Record<string, unknown> | null;
      if (!row) throw new Error("Unconfirmed account status response");
      return ok({
        suspended: row.suspended === true,
        suspension: (row.suspension && typeof row.suspension === "object" ? row.suspension : null) as ModerationStatus["suspension"],
        warnings: Array.isArray(row.warnings) ? row.warnings as ModerationStatus["warnings"] : [],
      });
    } catch (error) {
      return adminError(error, "Account notices could not be loaded. Please try again.");
    }
  }

  async function fetchAccountReports(status: AccountReportFilter = "open"): Promise<ServiceResult<AccountReport[]>> {
    try {
      const { data, error } = await client.rpc("admin_list_account_reports", { p_status: status });
      if (error) return adminError(error, "Account reports could not be loaded.");
      return ok(((data ?? []) as Array<Record<string, unknown>>).map(row => ({
        id: String(row.id), targetUserId: String(row.target_user_id), targetName: String(row.target_name ?? "Unknown"),
        targetEmail: String(row.target_email ?? ""), reporterId: String(row.reporter_id), reporterName: String(row.reporter_name ?? "Unknown"),
        reason: String(row.reason ?? "other"), details: row.details == null ? null : String(row.details),
        status: row.status as AccountReportStatus, createdAt: String(row.created_at ?? ""),
        resolvedAt: row.resolved_at == null ? null : String(row.resolved_at), resolvedBy: row.resolved_by == null ? null : String(row.resolved_by),
        resolutionNote: row.resolution_note == null ? null : String(row.resolution_note),
      })));
    } catch (error) {
      return adminError(error, "Account reports could not be loaded. Please try again.");
    }
  }

  async function resolveAccountReport(reportId: string, decision: "resolved" | "dismissed", note: string): Promise<ServiceResult<true>> {
    const trimmed = note.trim();
    if (trimmed.length < 3 || trimmed.length > 1000) return fail({ code: "validation", message: "Enter a decision reason of 3–1000 characters." });
    try {
      const { error } = await client.rpc("admin_resolve_account_report", { p_report_id: reportId, p_decision: decision, p_note: trimmed || null });
      if (error) return adminError(error, "The account report could not be closed.");
      return ok(true);
    } catch (error) {
      return adminError(error, "The account report could not be closed. Please try again.");
    }
  }

  async function fetchCategories(): Promise<ServiceResult<AdminCategory[]>> {
    try {
      const { data, error } = await client.rpc("admin_list_categories");
      if (error) return adminError(error, "Categories could not be loaded.");
      return ok(((data ?? []) as Array<Record<string, unknown>>).map(row => ({
        id: numeric(row.id), name: String(row.name ?? ""), slug: String(row.slug ?? ""),
        isActive: row.is_active === true, requiresCondition: row.requires_condition === true,
        createdAt: String(row.created_at ?? ""),
      })));
    } catch (error) {
      return adminError(error, "Categories could not be loaded. Please try again.");
    }
  }

  async function saveCategory(input: { id: number | null; name: string; slug: string; requiresCondition: boolean; isActive: boolean; reason: string }): Promise<ServiceResult<AdminCategory>> {
    const reason = input.reason.trim();
    if (reason.length < 3 || reason.length > 1000) return fail({ code: "validation", message: "Enter a category-change reason of 3–1000 characters." });
    try {
      const { data, error } = await client.rpc("admin_save_category", {
        p_category_id: input.id, p_name: input.name.trim(), p_slug: input.slug.trim(),
        p_requires_condition: input.requiresCondition, p_is_active: input.isActive, p_reason: reason,
      });
      if (error) return adminError(error, "The category could not be saved.");
      const row = data as Record<string, unknown> | null;
      if (!row?.id) throw new Error("Unconfirmed category response");
      return ok({ id: numeric(row.id), name: String(row.name), slug: String(row.slug), isActive: row.is_active === true, requiresCondition: row.requires_condition === true, createdAt: "" });
    } catch (error) {
      return adminError(error, "The category could not be saved. Please try again.");
    }
  }

  async function fetchMarketplaceSettings(): Promise<ServiceResult<MarketplaceSettings>> {
    try {
      const { data, error } = await client.rpc("get_marketplace_settings");
      if (error) return adminError(error, "Marketplace rules could not be loaded.");
      return ok(mapSettings(data));
    } catch (error) {
      return adminError(error, "Marketplace rules could not be loaded. Please try again.");
    }
  }

  async function updateMarketplaceSettings(input: MarketplaceSettingsInput, reason: string): Promise<ServiceResult<MarketplaceSettings>> {
    const trimmed = reason.trim();
    if (trimmed.length < 3 || trimmed.length > 1000) return fail({ code: "validation", message: "Enter a settings-change reason of 3–1000 characters." });
    try {
      const { data, error } = await client.rpc("admin_update_marketplace_settings", {
        p_marketplace_rules: input.marketplaceRules,
        p_prohibited_items: input.prohibitedItems,
        p_max_listing_photos: input.limits.maxListingPhotos,
        p_max_photo_bytes: input.limits.maxPhotoBytes,
        p_max_title_chars: input.limits.maxTitleChars,
        p_max_description_chars: input.limits.maxDescriptionChars,
        p_max_price: input.limits.maxPrice,
        p_max_guarantee_options: input.limits.maxGuaranteeOptions,
        p_reason: trimmed,
      });
      if (error) return adminError(error, "Marketplace rules could not be saved.");
      return ok(mapSettings(data));
    } catch (error) {
      return adminError(error, "Marketplace rules could not be saved. Please try again.");
    }
  }

  async function fetchAuditLog(query = "", entityType = "all"): Promise<ServiceResult<AuditEntry[]>> {
    try {
      const { data, error } = await client.rpc("admin_search_audit_log", {
        p_query: query.trim() || null,
        p_entity_type: entityType === "all" ? null : entityType,
        p_limit: 100,
      });
      if (error) return adminError(error, "The audit log could not be loaded.");
      return ok(((data ?? []) as Array<Record<string, unknown>>).map(row => ({
        id: String(row.id), actorId: String(row.actor_id), actorName: String(row.actor_name ?? "Unknown"),
        action: String(row.action ?? ""), entityType: String(row.entity_type ?? ""), entityId: String(row.entity_id ?? ""),
        reason: String(row.reason ?? ""), metadata: (row.metadata ?? {}) as Record<string, unknown>,
        createdAt: String(row.created_at ?? ""),
      })));
    } catch (error) {
      return adminError(error, "The audit log could not be loaded. Please try again.");
    }
  }

  return {
    fetchDashboardCounts,
    fetchPublishedListings,
    fetchHiddenListings,
    hideListing,
    restoreHiddenListing,
    fetchUsersPage,
    searchUsers,
    fetchUserDetails,
    moderateUser,
    fetchUserModerationActions,
    fetchMyModerationStatus,
    fetchAccountReports,
    resolveAccountReport,
    fetchCategories,
    saveCategory,
    fetchMarketplaceSettings,
    updateMarketplaceSettings,
    fetchAuditLog,
  };
}
