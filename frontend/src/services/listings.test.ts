import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import {
  MAX_PHOTO_BYTES,
  buildPhotoPath,
  checkPhotoFile,
  checkPhotoSelection,
  createListingsService,
  detectImageType,
  parsePrice,
  validateListingDraft,
} from "./listings";

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

const file = (name: string, type: string, size: number): File => {
  const blob = new File([new Uint8Array(size)], name, { type });
  return blob;
};

const validDraft = {
  listingType: "sell" as const,
  title: "Scientific calculator",
  description: "Works perfectly, cover included.",
  categoryId: 1,
  location: "Malabe",
  condition: "Good",
  price: 4500,
  guaranteeOptions: ["Return in same condition"],
};

describe("parsePrice", () => {
  it("accepts a positive price for rent and sell", () => {
    expect(parsePrice("rent", "350")).toEqual({ price: 350 });
    expect(parsePrice("sell", "4500.50")).toEqual({ price: 4500.5 });
  });

  it("forces donations to zero", () => {
    expect(parsePrice("donate", "999")).toEqual({ price: 0 });
  });

  it("treats an empty exchange amount as no cash amount", () => {
    expect(parsePrice("exchange", "  ")).toEqual({ price: null });
  });

  it("requires a price for rent and sell", () => {
    expect(parsePrice("rent", "").error).toMatch(/daily price/i);
    expect(parsePrice("sell", "").error).toMatch(/sale price/i);
  });

  it("refuses zero, negatives, more than two decimals and non-numbers", () => {
    expect(parsePrice("sell", "0").error).toMatch(/greater than zero/i);
    expect(parsePrice("sell", "-5").error).toBeTruthy();
    expect(parsePrice("sell", "12.345").error).toMatch(/two decimals/i);
    expect(parsePrice("sell", "abc").error).toMatch(/two decimals/i);
  });

  it("allows zero for an exchange cash amount", () => {
    expect(parsePrice("exchange", "0")).toEqual({ price: 0 });
  });
});

describe("validateListingDraft", () => {
  it("accepts a complete draft", () => {
    expect(validateListingDraft(validDraft)).toEqual({});
  });

  it("reports every missing field", () => {
    const errors = validateListingDraft({
      ...validDraft,
      title: "ab",
      description: "short",
      categoryId: null,
      location: "",
      condition: "",
      price: 0,
    });
    expect(Object.keys(errors).sort()).toEqual(
      ["categoryId", "condition", "description", "location", "price", "title"].sort(),
    );
  });

  it("keeps rent and sell prices above zero but allows an empty exchange", () => {
    expect(validateListingDraft({ ...validDraft, listingType: "rent", price: 0 }).price).toBeTruthy();
    expect(validateListingDraft({ ...validDraft, listingType: "exchange", price: null })).toEqual({});
    expect(validateListingDraft({ ...validDraft, listingType: "exchange", price: -1 }).price).toBeTruthy();
    expect(validateListingDraft({ ...validDraft, listingType: "donate", price: 10 }).price).toBeTruthy();
  });

  it("limits guarantee options to five", () => {
    const errors = validateListingDraft({
      ...validDraft,
      guaranteeOptions: ["a", "b", "c", "d", "e", "f"],
    });
    expect(errors.guaranteeOptions).toMatch(/at most 5/i);
  });
});

describe("photo rules", () => {
  it("accepts JPG and PNG up to 8 MB", () => {
    expect(checkPhotoFile(file("a.jpg", "image/jpeg", 1024))).toBeNull();
    expect(checkPhotoFile(file("b.png", "image/png", MAX_PHOTO_BYTES))).toBeNull();
  });

  it("refuses other formats, empty files and files over 8 MB", () => {
    expect(checkPhotoFile(file("c.gif", "image/gif", 1024))).toMatch(/JPG and PNG/i);
    expect(checkPhotoFile(file("d.pdf", "application/pdf", 1024))).toMatch(/JPG and PNG/i);
    expect(checkPhotoFile(file("e.png", "image/png", 0))).toMatch(/empty/i);
    expect(checkPhotoFile(file("f.png", "image/png", MAX_PHOTO_BYTES + 1))).toMatch(/8 MB/i);
  });

  it("refuses a fourth photo", () => {
    const three = [file("1.png", "image/png", 10), file("2.png", "image/png", 10), file("3.png", "image/png", 10)];
    expect(checkPhotoSelection(three, 0)).toBeNull();
    expect(checkPhotoSelection([file("4.png", "image/png", 10)], 3)).toMatch(/at most 3/i);
    expect(checkPhotoSelection([file("4.png", "image/png", 10)], 0)).toBeNull();
  });

  it("names the file that breaks a rule", () => {
    expect(checkPhotoSelection([file("bad.gif", "image/gif", 10)], 0)).toMatch(/bad\.gif/);
  });

  it("reads the real file signature", async () => {
    const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0])], "a.png", {
      type: "image/png",
    });
    const jpeg = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0])], "a.jpg", { type: "image/jpeg" });
    const renamed = new File([new TextEncoder().encode("hello world")], "fake.png", { type: "image/png" });

    expect(await detectImageType(png)).toBe("image/png");
    expect(await detectImageType(jpeg)).toBe("image/jpeg");
    expect(await detectImageType(renamed)).toBeNull();
  });
});

describe("buildPhotoPath", () => {
  it("uses userId/listingId/fileName and a safe file name", () => {
    const path = buildPhotoPath(
      "user-1",
      "listing-1",
      file("My Photo (final)!!.JPG", "image/jpeg", 10),
      0,
      1700000000000,
    );
    expect(path).toBe("user-1/listing-1/1700000000000-1-my-photo-final.jpg");
  });

  it("keeps the png extension for png files", () => {
    expect(buildPhotoPath("u", "l", file("x.png", "image/png", 1), 1, 5)).toBe("u/l/5-2-x.png");
  });
});

/** Minimal Supabase stand-in that records what the service uploads and cleans up. */
function fakeClient(options: { uploadFails?: number[]; insertFails?: number[] } = {}) {
  const uploads: string[] = [];
  const removed: string[] = [];
  const deletedIds: string[] = [];
  let imageCount = 0;

  const client = {
    auth: { getUser: async () => ({ data: { user: { id: "user-1" } }, error: null }) },
    from: (table: string) => {
      if (table !== "listing_images") throw new Error(`unexpected table ${table}`);
      return {
        select: () => ({ eq: async () => ({ data: [], error: null }) }),
        insert: (row: { storage_path: string }) => ({
          select: () => ({
            single: async () => {
              imageCount += 1;
              if (options.insertFails?.includes(imageCount)) {
                return { data: null, error: { message: "new row violates row-level security policy" } };
              }
              return {
                data: {
                  id: `image-${imageCount}`,
                  listing_id: "listing-1",
                  storage_path: row.storage_path,
                  sort_order: imageCount - 1,
                  created_at: "2026-12-03T00:00:00Z",
                },
                error: null,
              };
            },
          }),
        }),
        delete: () => ({
          in: async (_column: string, ids: string[]) => {
            deletedIds.push(...ids);
            return { error: null };
          },
        }),
      };
    },
    storage: {
      from: () => ({
        upload: async (path: string) => {
          uploads.push(path);
          return { error: options.uploadFails?.includes(uploads.length) ? { message: "Storage request failed" } : null };
        },
        remove: async (paths: string[]) => {
          removed.push(...paths);
          return { error: null };
        },
      }),
    },
  };

  return { client: client as unknown as SupabaseClient, uploads, removed, deletedIds };
}

const realPng = (name: string) => new File([PNG_BYTES], name, { type: "image/png" });

describe("uploadListingPhotos", () => {
  it("returns the saved image rows when every upload succeeds", async () => {
    const fake = fakeClient();
    const service = createListingsService(fake.client);

    const result = await service.uploadListingPhotos("listing-1", [realPng("one.png"), realPng("two.png")]);

    expect(result.error).toBeNull();
    expect(result.data!.map((image) => image.id)).toEqual(["image-1", "image-2"]);
    expect(fake.uploads.every((path) => path.startsWith("user-1/listing-1/"))).toBe(true);
    expect(fake.removed).toEqual([]);
  });

  it("removes the first file and its row when the second upload fails", async () => {
    const fake = fakeClient({ uploadFails: [2] });
    const service = createListingsService(fake.client);

    const result = await service.uploadListingPhotos("listing-1", [realPng("one.png"), realPng("two.png")]);

    expect(result.data).toBeNull();
    expect(result.error!.code).toBe("upload_failed");
    expect(result.error!.retryable).toBe(true);
    expect(result.error!.message).toMatch(/two\.png/);
    expect(fake.removed).toEqual([fake.uploads[0]]);
    expect(fake.deletedIds).toEqual(["image-1"]);
  });

  it("removes the uploaded file when its image row cannot be saved", async () => {
    const fake = fakeClient({ insertFails: [1] });
    const service = createListingsService(fake.client);

    const result = await service.uploadListingPhotos("listing-1", [realPng("one.png")]);

    expect(result.error!.code).toBe("upload_failed");
    expect(fake.removed).toEqual([fake.uploads[0]]);
    expect(fake.deletedIds).toEqual([]);
  });

  it("uploads nothing when a file is not a real image", async () => {
    const fake = fakeClient();
    const service = createListingsService(fake.client);

    const result = await service.uploadListingPhotos("listing-1", [
      realPng("one.png"),
      new File([new TextEncoder().encode("hello")], "fake.png", { type: "image/png" }),
    ]);

    expect(result.error!.code).toBe("invalid_photo");
    expect(fake.uploads).toEqual([]);
  });
});
