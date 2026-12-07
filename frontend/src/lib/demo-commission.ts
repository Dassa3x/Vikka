export const DEMO_COMMISSION_RATE = 0.05;
export const DEMO_COMMISSION_PERCENT = DEMO_COMMISSION_RATE * 100;
export const DEMO_FREE_LISTING_NUMBER = 1;

export type DemoCommissionPreview = {
  listingNumber: number;
  isFreeListing: boolean;
  commissionRate: number;
  commissionAmount: number | null;
  ownerAmount: number | null;
};

function roundLkr(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * A display-only estimate: the seller's first listing has no demo commission;
 * all later priced listings show a 5% fee estimate. It never charges money.
 */
export function calculateDemoCommission(price: number | null, previousListingCount: number): DemoCommissionPreview {
  const safePreviousListingCount = Number.isSafeInteger(previousListingCount) && previousListingCount >= 0 ? previousListingCount : 0;
  const listingNumber = safePreviousListingCount + 1;
  const isFreeListing = listingNumber === DEMO_FREE_LISTING_NUMBER;
  const commissionRate = isFreeListing ? 0 : DEMO_COMMISSION_RATE;

  if (price === null || !Number.isFinite(price) || price < 0) {
    return { listingNumber, isFreeListing, commissionRate, commissionAmount: null, ownerAmount: null };
  }

  const commissionAmount = isFreeListing ? 0 : roundLkr(price * DEMO_COMMISSION_RATE);
  return {
    listingNumber,
    isFreeListing,
    commissionRate,
    commissionAmount,
    ownerAmount: roundLkr(price - commissionAmount),
  };
}

export function formatDemoLkr(amount: number): string {
  return `Rs. ${amount.toLocaleString("en-LK", { maximumFractionDigits: 2 })}`;
}
