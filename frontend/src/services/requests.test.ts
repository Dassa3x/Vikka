import { describe, expect, it } from "vitest";
import { validateRentalDates } from "./requests";
import { formatPrice } from "./marketplace";

const day = (offset: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo" }).format(
    new Date(Date.now() + offset * 86_400_000),
  );

describe("validateRentalDates", () => {
  it("accepts one to fourteen days starting today or later", () => {
    expect(validateRentalDates(day(1), day(3))).toBeNull();
    expect(validateRentalDates(day(0), day(14))).toBeNull();
  });

  it("requires both dates", () => {
    expect(validateRentalDates("", day(2))).toMatch(/pickup date and a return date/i);
  });

  it("refuses a return date that is not after the pickup date", () => {
    expect(validateRentalDates(day(2), day(2))).toMatch(/after the pickup/i);
    expect(validateRentalDates(day(3), day(2))).toMatch(/after the pickup/i);
  });

  it("refuses a pickup date in the past", () => {
    expect(validateRentalDates(day(-1), day(1))).toMatch(/past/i);
  });

  it("refuses more than fourteen days", () => {
    expect(validateRentalDates(day(1), day(16))).toMatch(/14 days/i);
  });
});

describe("formatPrice", () => {
  it("shows donations as free and empty exchanges as open to offers", () => {
    expect(formatPrice({ type: "donate", price: 0, pricePeriod: null })).toBe("Free");
    expect(formatPrice({ type: "exchange", price: 0, pricePeriod: null })).toBe("Open to offers");
  });

  it("adds the period to rentals", () => {
    expect(formatPrice({ type: "rent", price: 350, pricePeriod: "day" })).toBe("Rs. 350 / day");
  });

  it("shows sale and exchange amounts without a period", () => {
    expect(formatPrice({ type: "sell", price: 4500, pricePeriod: null })).toBe("Rs. 4,500");
    expect(formatPrice({ type: "exchange", price: 1200, pricePeriod: null })).toBe("Rs. 1,200");
  });
});
