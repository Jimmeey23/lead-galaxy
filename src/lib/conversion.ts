/** Canonical lead conversion: Member ID (email fallback) + eligible sale on or after creation day. */
export const CONVERSION_RULE_VERSION = "member-or-email-eligible-sale-v10";
export const CONVERSION_DEFINITION = "Converted only when the same Member ID (or, failing that, the same email) has a succeeded, non-voided, positive-value sale on or after the lead creation date. Excludes the purchase that paid for the trial-completing visit (same membership bought on or before that visit; later repurchases count), retail, money-credit products, 2-for-1 (except in Bengaluru, where a 2-for-1 bought on or after the first trial class counts) and Intro Pack. Copper + Cloves Single Class Package and Copper + Cloves Credit count unless they are the membership used for the trial visit. Source conversion labels/dates do not establish conversion; same-day purchases qualify.";

export type ConversionSale = { memberId: string; date: string; value: number; membershipNames?: string[]; /** 2-for-1 purchase: converts only in Bengaluru, after the intro visit. */ twoForOne?: boolean };
export type SaleEligibilityInput = {
  memberId: string; date: string | null; value: number | null;
  paymentStatus: string; voided: boolean;
  category: string; product: string; paymentItem: string; membershipName: string;
};
const normalized = (value: string) => value.normalize("NFKC").toLowerCase()
  .replace(/[&+]/g, " and ").replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");

const validDay = (value: string | null): value is string => !!value &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) &&
  new Date(value).toISOString().slice(0, 10) === value;

export function isEligibleConversionSale(sale: SaleEligibilityInput, opts: { allowTwoForOne?: boolean } = {}): boolean {
  if (!sale.memberId.trim() || !validDay(sale.date) || !Number.isFinite(sale.value) || (sale.value ?? 0) <= 0 ||
    sale.paymentStatus.trim().toLowerCase() !== "succeeded" || sale.voided) return false;
  const names = [sale.category, sale.product, sale.paymentItem, sale.membershipName].map(normalized);
  return !names.some((name) =>
    /\bretail\b|\bmoney credits?\b|\bintro pack\b/.test(name) || (!opts.allowTwoForOne && /\b2 for 1\b/.test(name)));
}

/**
 * Earliest eligible sale. A sale is treated as the trial purchase (and skipped) only when it
 * matches a membership used on the trial visit AND was bought on or before that visit day.
 * Later repurchases of the same membership are genuine conversions.
 */
export function firstConversionSale(joinKey: string, createdAt: string | null, sales: readonly ConversionSale[],
  trialMembershipNames: readonly string[] = [], trialVisitDate: string | null = null,
  opts: { bengaluru?: boolean } = {}): ConversionSale | null {
  if (!joinKey.trim() || !validDay(createdAt)) return null;
  const excluded = new Set(trialMembershipNames.map(normalized).filter(Boolean));
  const isTrialPurchase = (sale: ConversionSale) => !!trialVisitDate && sale.date <= trialVisitDate &&
    !!sale.membershipNames?.some((name) => excluded.has(normalized(name)));
  return sales.reduce<ConversionSale | null>((first, sale) =>
    sale.date >= createdAt && !isTrialPurchase(sale) &&
    // Bengaluru only: a 2-for-1 bought on/after the first trial class is a conversion.
    (!sale.twoForOne || (!!opts.bengaluru && !!trialVisitDate && sale.date >= trialVisitDate)) &&
    (!first || sale.date < first.date) ? sale : first, null);
}

export function isWonStage(stage: string): boolean {
  return stage.trim().replace(/\s+/g, " ").toLowerCase() === "membership sold";
}
