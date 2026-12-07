import { describe, expect, it } from "vitest";
import { calculateDemoCommission, formatDemoLkr } from "./demo-commission";

describe("demo commission estimate", () => {
  it("waives the commission for the first listing", () => {
    expect(calculateDemoCommission(10_000, 0)).toEqual({
      listingNumber: 1,
      isFreeListing: true,
      commissionRate: 0,
      commissionAmount: 0,
      ownerAmount: 10_000,
    });
  });

  it("charges the 5% demo commission from the second listing onward", () => {
    expect(calculateDemoCommission(10_000, 1)).toMatchObject({
      listingNumber: 2,
      isFreeListing: false,
      commissionRate: 0.05,
      commissionAmount: 500,
      ownerAmount: 9500,
    });
    expect(calculateDemoCommission(10_000, 2)).toMatchObject({
      listingNumber: 3,
      isFreeListing: false,
      commissionAmount: 500,
      ownerAmount: 9500,
    });
  });

  it("rounds the commission and owner amount to cents", () => {
    expect(calculateDemoCommission(99.99, 1)).toMatchObject({
      commissionAmount: 5,
      ownerAmount: 94.99,
    });
  });

  it("leaves the estimate blank when no valid price is available", () => {
    expect(calculateDemoCommission(null, 0)).toMatchObject({
      commissionAmount: null,
      ownerAmount: null,
    });
  });

  it("formats Sri Lankan rupee estimates", () => {
    expect(formatDemoLkr(1250)).toBe("Rs. 1,250");
    expect(formatDemoLkr(5.5)).toBe("Rs. 5.5");
  });
});
