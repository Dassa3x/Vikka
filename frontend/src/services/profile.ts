import type { SupabaseClient } from "@supabase/supabase-js";
import {
  validateBirthYear,
  validateCinecIdNumber,
  validateFacultyName,
  validateFullName,
  validateLivingAddress,
  validatePhoneNumber,
} from "../lib/validation";
import { detectImageType } from "./listings";
import { fail, ok, toServiceError, type ServiceResult } from "./types";

export const PROFILE_PHOTO_BUCKET = "profile-photos";
export const PROFILE_PHOTO_URL_TTL_SECONDS = 900;
export const MAX_PROFILE_PHOTO_BYTES = 5 * 1024 * 1024;

export type EditableProfile = {
  fullName: string;
  phoneNumber: string;
  birthYear: string;
  facultyName: string;
  cinecIdNumber: string;
  livingAddress: string;
  avatarPath: string | null;
};

export type EditableProfileDraft = Omit<EditableProfile, "avatarPath">;
export type EditableProfileField = keyof EditableProfileDraft;
export type EditableProfileErrors = Partial<Record<EditableProfileField | "photo", string>>;

export type LoadedEditableProfile = {
  profile: EditableProfile;
  avatarUrl: string | null;
  photoWarning: string | null;
};

export type SaveEditableProfileResult = {
  avatarPath: string | null;
  warning: string | null;
};

export type SaveEditableProfileOptions = {
  currentAvatarPath: string | null;
  photoFile?: File | null;
  clearPhoto?: boolean;
};

export function validateEditableProfile(draft: EditableProfileDraft): EditableProfileErrors {
  const errors: EditableProfileErrors = {};
  const fullNameError = validateFullName(draft.fullName);
  const phoneError = validatePhoneNumber(draft.phoneNumber);
  const cinecIdError = validateCinecIdNumber(draft.cinecIdNumber);
  const livingAddressError = validateLivingAddress(draft.livingAddress);

  if (fullNameError) errors.fullName = fullNameError;
  if (phoneError) errors.phoneNumber = phoneError;
  if (cinecIdError) errors.cinecIdNumber = cinecIdError;
  if (livingAddressError) errors.livingAddress = livingAddressError;

  if (draft.birthYear.trim()) {
    const birthYearError = validateBirthYear(draft.birthYear);
    if (birthYearError) errors.birthYear = birthYearError;
  }
  if (draft.facultyName.trim()) {
    const facultyError = validateFacultyName(draft.facultyName);
    if (facultyError) errors.facultyName = facultyError;
  }

  return errors;
}

/** Fetches only the caller's private avatar path and returns a short-lived URL for the sidebar. */
export async function fetchEditableProfileAvatarUrl(client: SupabaseClient): Promise<string | null> {
  try {
    const { data: { user }, error: userError } = await client.auth.getUser();
    if (userError || !user) return null;

    const { data, error } = await client
      .from("profiles")
      .select("avatar_path")
      .eq("id", user.id)
      .single();
    if (error || !data) return null;

    const avatarPath = (data as { avatar_path: string | null }).avatar_path;
    if (!avatarPath) return null;

    const { data: signedPhoto, error: signedPhotoError } = await client.storage
      .from(PROFILE_PHOTO_BUCKET)
      .createSignedUrl(avatarPath, PROFILE_PHOTO_URL_TTL_SECONDS);
    if (signedPhotoError || !signedPhoto?.signedUrl) return null;
    return signedPhoto.signedUrl;
  } catch {
    return null;
  }
}

/** Fetches only the caller's private profile and signs its private avatar. */
export async function fetchEditableProfile(
  client: SupabaseClient,
): Promise<ServiceResult<LoadedEditableProfile>> {
  try {
    const { data: { user }, error: userError } = await client.auth.getUser();
    if (userError || !user) {
      return fail(toServiceError(userError ?? { code: "not_authenticated" }, "Please log in again."));
    }

    const { data, error } = await client
      .from("profiles")
      .select("full_name, contact_phone, birth_year, faculty_name, cinec_id_number, living_address, avatar_path")
      .eq("id", user.id)
      .single();

    if (error || !data) {
      return fail(toServiceError(error, "Could not load your profile."));
    }

    const row = data as {
      full_name: string | null;
      contact_phone: string | null;
      birth_year: number | null;
      faculty_name: string | null;
      cinec_id_number: string | null;
      living_address: string | null;
      avatar_path: string | null;
    };
    const profile: EditableProfile = {
      fullName: row.full_name ?? "",
      phoneNumber: row.contact_phone ?? "",
      birthYear: row.birth_year === null ? "" : String(row.birth_year),
      facultyName: row.faculty_name ?? "",
      cinecIdNumber: row.cinec_id_number ?? "",
      livingAddress: row.living_address ?? "",
      avatarPath: row.avatar_path,
    };

    let avatarUrl: string | null = null;
    let photoWarning: string | null = null;
    if (profile.avatarPath) {
      try {
        const { data: signedPhoto, error: signedPhotoError } = await client.storage
          .from(PROFILE_PHOTO_BUCKET)
          .createSignedUrl(profile.avatarPath, PROFILE_PHOTO_URL_TTL_SECONDS);
        if (signedPhotoError || !signedPhoto?.signedUrl) {
          photoWarning = "Your profile photo could not be loaded. You can choose a new one below.";
        } else {
          avatarUrl = signedPhoto.signedUrl;
        }
      } catch {
        photoWarning = "Your profile photo could not be loaded. You can choose a new one below.";
      }
    }

    return ok({ profile, avatarUrl, photoWarning });
  } catch (error) {
    return fail(toServiceError(error, "Could not load your profile."));
  }
}

/**
 * Saves a complete, validated profile through the authenticated RPC. A newly
 * uploaded avatar is rolled back if the profile update fails; the previous
 * private object is cleaned up only after the new profile path is committed.
 */
export async function saveEditableProfile(
  client: SupabaseClient,
  draft: EditableProfileDraft,
  options: SaveEditableProfileOptions,
): Promise<ServiceResult<SaveEditableProfileResult>> {
  const fieldErrors = validateEditableProfile(draft);
  if (Object.keys(fieldErrors).length > 0) {
    return fail({
      code: "validation",
      message: "Check the highlighted profile details.",
      fields: fieldErrors,
    });
  }

  const photoFile = options.photoFile ?? null;
  let photoType: "image/jpeg" | "image/png" | null = null;
  if (photoFile) {
    if (photoFile.size <= 0) {
      return fail({ code: "invalid_photo", message: "Choose a non-empty JPG or PNG profile photo." });
    }
    if (photoFile.size > MAX_PROFILE_PHOTO_BYTES) {
      return fail({ code: "invalid_photo", message: "Profile photos must be 5 MB or smaller." });
    }
    try {
      photoType = await detectImageType(photoFile);
    } catch (error) {
      return fail({ code: "invalid_photo", message: "Could not read the profile photo. Choose a JPG or PNG image.", cause: error });
    }
    if (!photoType) {
      return fail({ code: "invalid_photo", message: "The selected file is not a real JPG or PNG image." });
    }
  }

  let uploadedPath: string | null = null;
  const rollbackUploadedPhoto = async () => {
    if (!uploadedPath) return;
    const path = uploadedPath;
    uploadedPath = null;
    try {
      await client.storage.from(PROFILE_PHOTO_BUCKET).remove([path]);
    } catch {
      // The profile save is already failing; a storage cleanup retry is safe.
    }
  };

  try {
    const { data: { user }, error: userError } = await client.auth.getUser();
    if (userError || !user) {
      return fail(toServiceError(userError ?? { code: "not_authenticated" }, "Please log in again."));
    }

    let nextAvatarPath = options.clearPhoto ? null : options.currentAvatarPath;

    if (photoFile && photoType) {
      const photoId = globalThis.crypto.randomUUID();
      const extension = photoType === "image/png" ? "png" : "jpg";
      uploadedPath = `${user.id}/avatar-${photoId}.${extension}`;
      const { error: uploadError } = await client.storage
        .from(PROFILE_PHOTO_BUCKET)
        .upload(uploadedPath, photoFile, {
          upsert: false,
          contentType: photoType,
          cacheControl: "3600",
        });
      if (uploadError) {
        await rollbackUploadedPhoto();
        return fail(toServiceError(uploadError, "Could not upload your profile photo."));
      }
      nextAvatarPath = uploadedPath;
    }

    const { error: profileError } = await client.rpc("update_my_profile_details", {
      p_full_name: draft.fullName.trim(),
      p_contact_phone: draft.phoneNumber.trim(),
      p_birth_year: draft.birthYear.trim() ? Number(draft.birthYear.trim()) : null,
      p_faculty_name: draft.facultyName.trim() || null,
      p_cinec_id_number: draft.cinecIdNumber.trim(),
      p_living_address: draft.livingAddress.trim() || null,
      p_avatar_path: nextAvatarPath,
    });

    if (profileError) {
      await rollbackUploadedPhoto();
      return fail(toServiceError(profileError, "Could not save your profile."));
    }

    // The database now points at this object. Do not roll it back if any of
    // the best-effort cleanup or auth-metadata synchronization below fails.
    uploadedPath = null;
    let warning: string | null = null;
    const addWarning = (nextWarning: string) => {
      warning = warning ? `${warning} ${nextWarning}` : nextWarning;
    };

    if (options.currentAvatarPath && options.currentAvatarPath !== nextAvatarPath) {
      try {
        const { error: removeError } = await client.storage
          .from(PROFILE_PHOTO_BUCKET)
          .remove([options.currentAvatarPath]);
        if (removeError) addWarning("Your profile was saved, but the previous photo could not be removed.");
      } catch {
        addWarning("Your profile was saved, but the previous photo could not be removed.");
      }
    }

    try {
      const { error: authError } = await client.auth.updateUser({
        data: { full_name: draft.fullName.trim() },
      });
      if (authError) addWarning("Your account display name may take a moment to refresh.");
    } catch {
      addWarning("Your account display name may take a moment to refresh.");
    }

    return ok({ avatarPath: nextAvatarPath, warning });
  } catch (error) {
    await rollbackUploadedPhoto();
    return fail(toServiceError(error, "Could not save your profile."));
  }
}
