export const RENTAL_AGREEMENT_VERSION = "rental-v2";
export const RENTAL_AGREEMENT_CLAUSES = [
  "I agree to return the item, with its listed accessories, by the return date shown above and to follow the selected guarantee.",
  "Only if the selected guarantee explicitly requires temporary custody of my NIC or CINEC Student ID, I agree to hand over that document at collection until I return the item. A visual-check-only option does not permit retention.",
  "The owner agrees to keep any entrusted document secure, not copy, photograph, upload or share it, and return it when the item is returned. A fee or damage dispute does not permit continued retention of an identity document.",
  "Do not use an ID-custody option where applicable law or the issuing institution prohibits it. The parties must choose another guarantee if custody is not permitted.",
  "Vikka does not verify identity documents, hold payments or guarantee item recovery. Online acceptance records agreement; it is not proof of physical handover or a guarantee of legal enforceability.",
  "Vikka is a platform that connects item owners and customers. Vikka does not receive, hold, verify, or safeguard identity documents, and is not a party to any document-custody arrangement between users. The owner is responsible for the safekeeping and prompt return of any document they receive. To the extent permitted by applicable law, Vikka is not responsible for loss, damage, misuse, or non-return of documents exchanged between users. Nothing in these terms excludes liability that cannot legally be excluded.",
];
export type RentalAgreement = {
  version: string;
  clauses: string[];
  item: string;
  pickup_date: string;
  return_date: string;
  guarantee: string | null;
  daily_price: number;
  total: number;
  customer_agreed_at?: string;
  owner_agreed_at?: string | null;
};
