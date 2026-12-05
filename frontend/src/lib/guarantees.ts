export const DEFAULT_RENTAL_GUARANTEES = [
  "Temporary custody of CINEC Student ID until item return (where permitted)",
  "Temporary custody of NIC until item return (where permitted)",
];
export const rentalGuarantees = (options: string[] = []) => [...new Set([...DEFAULT_RENTAL_GUARANTEES, ...options])];
