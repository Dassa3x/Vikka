import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  fetchEditableProfile,
  fetchEditableProfileAvatarUrl,
  MAX_PROFILE_PHOTO_BYTES,
  PROFILE_PHOTO_BUCKET,
  saveEditableProfile,
  validateEditableProfile,
} from "./profile";

const userId = "42f05f77-1fc1-42d8-9d7f-d25e60f6af4d";
const previousAvatarPath = `${userId}/avatar-7b4c02e1-851a-4775-8ed2-f762dc98801f.jpg`;

function draft(overrides: Partial<{
  fullName: string;
  phoneNumber: string;
  birthYear: string;
  facultyName: string;
  cinecIdNumber: string;
  livingAddress: string;
}> = {}) {
  return {
    fullName: "Nimal Perera",
    phoneNumber: "0712 345 678",
    birthYear: "",
    facultyName: "",
    cinecIdNumber: "CINEC-2026-001",
    livingAddress: "",
    ...overrides,
  };
}

function fakeClient() {
  const getUser = vi.fn().mockResolvedValue({ data: { user: { id: userId } }, error: null });
  const updateUser = vi.fn().mockResolvedValue({ error: null });
  const select = vi.fn();
  const eq = vi.fn();
  const single = vi.fn();
  select.mockReturnValue({ eq });
  eq.mockReturnValue({ single });
  const from = vi.fn().mockReturnValue({ select, eq, single });
  const rpc = vi.fn().mockResolvedValue({ error: null });
  const upload = vi.fn().mockResolvedValue({ error: null });
  const remove = vi.fn().mockResolvedValue({ error: null });
  const createSignedUrl = vi.fn().mockResolvedValue({ data: { signedUrl: "https://signed.example/avatar.jpg" }, error: null });
  const storageFrom = vi.fn().mockReturnValue({ upload, remove, createSignedUrl });

  return {
    client: {
      auth: { getUser, updateUser },
      from,
      rpc,
      storage: { from: storageFrom },
    } as unknown as SupabaseClient,
    getUser,
    updateUser,
    from,
    select,
    eq,
    single,
    rpc,
    upload,
    remove,
    createSignedUrl,
    storageFrom,
  };
}

describe("editable profile validation", () => {
  it("requires the phone number and CINEC ID, while allowing optional fields to be empty", () => {
    const errors = validateEditableProfile(draft({ phoneNumber: "", cinecIdNumber: "" }));
    expect(errors.phoneNumber).toMatch(/phone number/i);
    expect(errors.cinecIdNumber).toMatch(/CINEC ID/i);
    expect(errors.birthYear).toBeUndefined();
    expect(errors.facultyName).toBeUndefined();
    expect(errors.livingAddress).toBeUndefined();
  });

  it("keeps the living address optional but enforces its maximum length", () => {
    const errors = validateEditableProfile(draft({ livingAddress: "x".repeat(301) }));
    expect(errors.livingAddress).toMatch(/300 characters/i);
  });

  it("validates optional birth year and faculty when supplied", () => {
    const errors = validateEditableProfile(draft({ birthYear: "2099", facultyName: "x" }));
    expect(errors.birthYear).toMatch(/year from/i);
    expect(errors.facultyName).toBeUndefined();
  });
});

describe("profile loading and secure save", () => {
  let api: ReturnType<typeof fakeClient>;

  beforeEach(() => {
    api = fakeClient();
  });

  it("loads a short-lived URL for the caller's private profile photo", async () => {
    api.single.mockResolvedValue({ data: { avatar_path: previousAvatarPath }, error: null });

    await expect(fetchEditableProfileAvatarUrl(api.client)).resolves.toBe("https://signed.example/avatar.jpg");
    expect(api.from).toHaveBeenCalledWith("profiles");
    expect(api.select).toHaveBeenCalledWith("avatar_path");
    expect(api.createSignedUrl).toHaveBeenCalledWith(previousAvatarPath, 900);
  });

  it("loads private profile details and signs only the owner's avatar", async () => {
    api.single.mockResolvedValue({
      data: {
        full_name: "Nimal Perera",
        contact_phone: "+94712345678",
        birth_year: 2002,
        faculty_name: "Faculty of Computing",
        cinec_id_number: "CINEC-2026-001",
        living_address: "No. 10, Galle Road, Matara",
        avatar_path: previousAvatarPath,
      },
      error: null,
    });

    const result = await fetchEditableProfile(api.client);
    expect(result.error).toBeNull();
    if (result.error) return;
    expect(result.data.profile).toEqual({
      fullName: "Nimal Perera",
      phoneNumber: "+94712345678",
      birthYear: "2002",
      facultyName: "Faculty of Computing",
      cinecIdNumber: "CINEC-2026-001",
      livingAddress: "No. 10, Galle Road, Matara",
      avatarPath: previousAvatarPath,
    });
    expect(result.data.avatarUrl).toBe("https://signed.example/avatar.jpg");
    expect(api.from).toHaveBeenCalledWith("profiles");
    expect(api.select).toHaveBeenCalledWith("full_name, contact_phone, birth_year, faculty_name, cinec_id_number, living_address, avatar_path");
    expect(api.storageFrom).toHaveBeenCalledWith(PROFILE_PHOTO_BUCKET);
    expect(api.createSignedUrl).toHaveBeenCalledWith(previousAvatarPath, 900);
  });

  it("saves through the caller-scoped RPC and replaces the private avatar safely", async () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const photo = new File([pngBytes], "avatar.png", { type: "image/png" });
    vi.spyOn(globalThis.crypto, "randomUUID").mockReturnValue("a5b77ee0-907a-4551-9732-0c39fc121873");

    const result = await saveEditableProfile(api.client, draft({
      birthYear: "2002",
      facultyName: "Faculty of Computing",
      livingAddress: "No. 10, Galle Road, Matara",
    }), {
      currentAvatarPath: previousAvatarPath,
      photoFile: photo,
    });

    expect(result.error).toBeNull();
    if (result.error) return;
    expect(result.data.avatarPath).toBe(`${userId}/avatar-a5b77ee0-907a-4551-9732-0c39fc121873.png`);
    expect(api.upload).toHaveBeenCalledWith(
      result.data.avatarPath,
      photo,
      expect.objectContaining({ upsert: false, contentType: "image/png" }),
    );
    expect(api.rpc).toHaveBeenCalledWith("update_my_profile_details", {
      p_full_name: "Nimal Perera",
      p_contact_phone: "0712 345 678",
      p_birth_year: 2002,
      p_faculty_name: "Faculty of Computing",
      p_cinec_id_number: "CINEC-2026-001",
      p_living_address: "No. 10, Galle Road, Matara",
      p_avatar_path: result.data.avatarPath,
    });
    expect(api.remove).toHaveBeenCalledWith([previousAvatarPath]);
    expect(api.updateUser).toHaveBeenCalledWith({ data: { full_name: "Nimal Perera" } });
  });

  it("rejects an invalid profile before upload or database writes", async () => {
    const result = await saveEditableProfile(api.client, draft({ phoneNumber: "", cinecIdNumber: "" }), {
      currentAvatarPath: null,
      photoFile: new File([new Uint8Array([1, 2, 3])], "fake.png", { type: "image/png" }),
    });

    expect(result.error?.code).toBe("validation");
    expect(result.error?.fields).toHaveProperty("phoneNumber");
    expect(result.error?.fields).toHaveProperty("cinecIdNumber");
    expect(api.upload).not.toHaveBeenCalled();
    expect(api.rpc).not.toHaveBeenCalled();
  });

  it("rejects oversized or renamed non-image uploads", async () => {
    const oversized = new File([new Uint8Array(MAX_PROFILE_PHOTO_BYTES + 1)], "large.png", { type: "image/png" });
    const oversizedResult = await saveEditableProfile(api.client, draft(), { currentAvatarPath: null, photoFile: oversized });
    expect(oversizedResult.error?.code).toBe("invalid_photo");
    expect(api.upload).not.toHaveBeenCalled();

    const renamed = new File([new TextEncoder().encode("not an image")], "fake.png", { type: "image/png" });
    const renamedResult = await saveEditableProfile(api.client, draft(), { currentAvatarPath: null, photoFile: renamed });
    expect(renamedResult.error?.code).toBe("invalid_photo");
    expect(api.upload).not.toHaveBeenCalled();
  });

  it("rolls back a new avatar when the profile RPC rejects the save", async () => {
    const photo = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], "avatar.jpg", { type: "image/jpeg" });
    vi.spyOn(globalThis.crypto, "randomUUID").mockReturnValue("a5b77ee0-907a-4551-9732-0c39fc121873");
    api.rpc.mockResolvedValue({ error: { code: "22023", message: "CINEC ID number is invalid" } });

    const result = await saveEditableProfile(api.client, draft(), { currentAvatarPath: null, photoFile: photo });
    expect(result.error?.message).toBe("CINEC ID number is invalid");
    expect(api.upload).toHaveBeenCalledTimes(1);
    expect(api.remove).toHaveBeenCalledWith([`${userId}/avatar-a5b77ee0-907a-4551-9732-0c39fc121873.jpg`]);
    expect(api.updateUser).not.toHaveBeenCalled();
  });
});
