export const DEFAULT_RENTAL_GUARANTEES = [
  "Temporary custody of CINEC Student ID until item return (where permitted)",
  "Temporary custody of NIC until item return (where permitted)",
] as const;

export const MAX_CUSTOM_GUARANTEE_OPTIONS = 5;
export const MAX_RENTAL_GUARANTEE_OPTIONS = DEFAULT_RENTAL_GUARANTEES.length + MAX_CUSTOM_GUARANTEE_OPTIONS;

/** Normalize exactly the guarantees the listing owner chose to offer. */
export const rentalGuarantees = (options: string[] = []): string[] =>
  [...new Set(options.map((option) => option.trim()).filter(Boolean))];

/** Old listings used implicit platform defaults; keep them until their owner saves explicit choices. */
export const effectiveRentalGuarantees = (options: string[] = [], explicitlySelected = false): string[] =>
  rentalGuarantees(explicitlySelected ? options : [...DEFAULT_RENTAL_GUARANTEES, ...options]);
