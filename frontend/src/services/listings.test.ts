import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import {
  LISTING_LOCATIONS,
  MAX_PICKUP_LOCATION,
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

describe("listing general-area options", () => {
  it("removes Kaduwela and Battaramulla and renames Millennium Junction", () => {
    expect(LISTING_LOCATIONS).toEqual([
      "CINEC Campus",
      "Malabe",
      "CINEC Hostel",
      "Millennium Junction",
      "Other",
    ]);
    expect(LISTING_LOCATIONS).not.toContain("Kaduwela");
    expect(LISTING_LOCATIONS).not.toContain("Battaramulla");
    expect(LISTING_LOCATIONS).not.toContain("Millennium City");
  });
});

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

  it("applies the current marketplace limits and category condition rule", () => {
    expect(parsePrice("sell", "150", 100).error).toMatch(/at or below/i);
    expect(validateListingDraft({ ...validDraft, title: "A title longer than this limit", description: "A description longer than the configured limit", condition: "", price: 150, guaranteeOptions: ["one", "two"] }, {
      maxTitleChars: 10,
      maxDescriptionChars: 20,
      maxPrice: 100,
      maxGuaranteeOptions: 1,
    }, { requiresCondition: false })).toMatchObject({
      title: expect.stringMatching(/10 characters or fewer/),
      description: expect.stringMatching(/20 characters or fewer/),
      price: expect.any(String),
      guaranteeOptions: expect.stringMatching(/at most 1/),
    });
    expect(validateListingDraft({ ...validDraft, condition: "" }, {}, { requiresCondition: false }).condition).toBeUndefined();
    expect(validateListingDraft({ ...validDraft, condition: "" }, {}, { requiresCondition: true }).condition).toBeTruthy();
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

  it("allows up to five custom guarantees in addition to the two suggestions", () => {
    const defaults = [
      "Temporary custody of CINEC Student ID until item return (where permitted)",
      "Temporary custody of NIC until item return (where permitted)",
    ];
    expect(validateListingDraft({ ...validDraft, guaranteeOptions: [...defaults, "a", "b", "c", "d", "e"] })).toEqual({});
    const errors = validateListingDraft({
      ...validDraft,
      guaranteeOptions: ["a", "b", "c", "d", "e", "f"],
    });
    expect(errors.guaranteeOptions).toMatch(/at most 5 custom/i);
  });

  it("treats the pickup location as optional but limits its length", () => {
    expect(validateListingDraft({ ...validDraft, pickupLocation: "Main library entrance" })).toEqual({});
    expect(validateListingDraft({ ...validDraft, pickupLocation: "" })).toEqual({});
    expect(validateListingDraft({ ...validDraft, pickupLocation: "x".repeat(MAX_PICKUP_LOCATION + 1) })).toMatchObject({
      pickupLocation: expect.stringMatching(/200 characters or fewer/),
    });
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

  it("uses configurable photo-count and byte limits", () => {
    const photo = file("2.png", "image/png", 1024 * 1024 + 1);
    expect(checkPhotoSelection([photo], 0, 2, 1024 * 1024)).toMatch(/1 MB or smaller/i);
    expect(checkPhotoSelection([file("1.png", "image/png", 10)], 1, 1, 1024 * 1024)).toMatch(/at most 1/i);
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

describe("fetchOwnListingCount", () => {
  it("returns the current user's listing count using a count-only query", async () => {
    const client = {
      auth: { getUser: async () => ({ data: { user: { id: "seller-1" } }, error: null }) },
      from: (table: string) => {
        expect(table).toBe("listings");
        return {
          select: (columns: string, options: { count: string; head: boolean }) => {
            expect(columns).toBe("id");
            expect(options).toEqual({ count: "exact", head: true });
            return {
              eq: async (column: string, value: string) => {
                expect(column).toBe("seller_id");
                expect(value).toBe("seller-1");
                return { count: 3, error: null };
              },
            };
          },
        };
      },
    } as unknown as SupabaseClient;

    expect(await createListingsService(client).fetchOwnListingCount()).toEqual({ data: 3, error: null });
  });
});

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

/** A query builder whose every step returns itself and which resolves to `result`. */
function chain(result: unknown) {
  const builder: Record<string, unknown> = {};
  for (const method of ["eq", "select", "order"]) {
    builder[method] = () => builder;
  }
  builder.single = async () => result;
  builder.maybeSingle = async () => result;
  builder.then = (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
    Promise.resolve(result).then(resolve, reject);
  return builder;
}

function managementClient(handlers: {
  listings?: (action: "update" | "delete" | "select") => unknown;
  images?: (action: "delete") => unknown;
  storageRemove?: () => { error: unknown };
}) {
  const calls: string[] = [];
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: "user-1" } }, error: null }) },
    from: (table: string) => {
      if (table === "listings") {
        return {
          update: (values: Record<string, unknown>) => {
            calls.push(`update:${JSON.stringify(values)}`);
            return chain(handlers.listings?.("update"));
          },
          delete: () => {
            calls.push("delete:listings");
            return chain(handlers.listings?.("delete"));
          },
          select: () => {
            calls.push("select:listings");
            return chain(handlers.listings?.("select"));
          },
        };
      }
      if (table === "listing_images") {
        return {
          delete: () => {
            calls.push("delete:listing_images");
            return chain(handlers.images?.("delete"));
          },
        };
      }
      throw new Error(`unexpected table ${table}`);
    },
    storage: {
      from: () => ({
        remove: async (paths: string[]) => {
          calls.push(`storage.remove:${paths.join(",")}`);
          return handlers.storageRemove?.() ?? { error: null };
        },
      }),
    },
  };
  return { client: client as unknown as SupabaseClient, calls };
}

describe("listing management", () => {
  it("sends a status change for an own listing and returns the saved row", async () => {
    const fake = managementClient({
      listings: () => ({ data: { id: "listing-1", status: "deactivated" }, error: null }),
    });
    const result = await createListingsService(fake.client).setListingStatus("listing-1", "deactivated");

    expect(result.error).toBeNull();
    expect(result.data!.status).toBe("deactivated");
    expect(fake.calls).toEqual(['update:{"status":"deactivated"}']);
  });

  it("shows the database's own rule when a status change is refused", async () => {
    const fake = managementClient({
      listings: () => ({
        data: null,
        error: { code: "42501", message: "A listing cannot move from approved to draft" },
      }),
    });
    const result = await createListingsService(fake.client).setListingStatus("listing-1", "pending");

    expect(result.data).toBeNull();
    expect(result.error!.code).toBe("permission_denied");
    expect(result.error!.message).toBe("A listing cannot move from approved to draft");
  });

  it("never shows a raw row-level security message", async () => {
    const fake = managementClient({
      listings: () => ({
        data: null,
        error: { code: "42501", message: 'new row violates row-level security policy for table "listings"' },
      }),
    });
    const result = await createListingsService(fake.client).setListingStatus("listing-1", "pending");

    expect(result.error!.message).not.toMatch(/row-level security/i);
  });

  it("reports the database reason when a listing with history cannot be deleted", async () => {
    const fake = managementClient({
      listings: () => ({
        data: null,
        error: { code: "23503", message: "A listing with requests cannot be deleted. Deactivate it instead." },
      }),
    });
    const result = await createListingsService(fake.client).deleteListing("listing-1");

    expect(result.data).toBeNull();
    expect(result.error!.message).toMatch(/cannot be deleted/);
  });

  it("reports a delete that reached no row", async () => {
    const fake = managementClient({ listings: () => ({ data: [], error: null }) });
    const result = await createListingsService(fake.client).deleteListing("listing-1");

    expect(result.data).toBeNull();
    expect(result.error!.code).toBe("permission_denied");
  });

  it("removes the image row first and then the stored object", async () => {
    const fake = managementClient({ images: () => ({ data: [{ id: "image-1" }], error: null }) });
    const result = await createListingsService(fake.client).removeListingPhoto("listing-1", "image-1", "user-1/listing-1/a.png");

    expect(result.error).toBeNull();
    expect(result.data!.storageRemoved).toBe(true);
    expect(fake.calls).toEqual(["delete:listing_images", "storage.remove:user-1/listing-1/a.png"]);
  });

  it("says so when the row is gone but the stored file could not be deleted", async () => {
    const fake = managementClient({
      images: () => ({ data: [{ id: "image-1" }], error: null }),
      storageRemove: () => ({ error: { message: "Storage request failed" } }),
    });
    const result = await createListingsService(fake.client).removeListingPhoto("listing-1", "image-1", "user-1/listing-1/a.png");

    expect(result.error).toBeNull();
    expect(result.data!.storageRemoved).toBe(false);
  });

  it("does not touch storage when the image row was not the caller's", async () => {
    const fake = managementClient({ images: () => ({ data: [], error: null }) });
    const result = await createListingsService(fake.client).removeListingPhoto("listing-1", "image-1", "user-1/listing-1/a.png");

    expect(result.error!.code).toBe("not_found");
    expect(fake.calls).toEqual(["delete:listing_images"]);
  });

  it("does not offer a listing that is not the caller's for editing", async () => {
    const fake = managementClient({ listings: () => ({ data: null, error: null }) });
    const result = await createListingsService(fake.client).fetchOwnListing("listing-1");

    expect(result.error!.code).toBe("not_found");
  });
});
