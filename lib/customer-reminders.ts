import { parseFollowUpDate } from "./quote-follow-up";

const DAY_IN_MILLISECONDS = 24 * 60 * 60 * 1000;

export const customerReminderTypes = [
  "quote_acceptance",
  "invoice_due",
  "invoice_overdue",
] as const;

export type CustomerReminderType = (typeof customerReminderTypes)[number];

export function isCustomerReminderType(value: string): value is CustomerReminderType {
  return customerReminderTypes.some((type) => type === value);
}

export function getTodayInDublin(now = new Date()): string {
  if (Number.isNaN(now.getTime())) throw new Error("A valid current date is required.");
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Dublin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${value("year")}-${value("month")}-${value("day")}`;
}

function addDays(date: string, days: number): string {
  const parsed = parseFollowUpDate(date);
  if (!parsed) throw new Error("A valid date is required.");
  return new Date(Date.parse(`${parsed}T00:00:00.000Z`) + days * DAY_IN_MILLISECONDS)
    .toISOString()
    .slice(0, 10);
}

function dateInDublin(value: string): string | null {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return getTodayInDublin(parsed);
}

export function getQuoteAcceptanceReminderDate(
  sentAt: string,
  manualFollowUpDate: string | null = null,
): string | null {
  if (manualFollowUpDate) return parseFollowUpDate(manualFollowUpDate) ?? null;
  const sentDate = dateInDublin(sentAt);
  return sentDate ? addDays(sentDate, 3) : null;
}

export function getInvoiceReminderType(
  dueDate: string,
  today: string,
): "invoice_due" | "invoice_overdue" | null {
  const parsedDueDate = parseFollowUpDate(dueDate);
  const parsedToday = parseFollowUpDate(today);
  if (!parsedDueDate || !parsedToday || parsedDueDate > parsedToday) return null;

  const daysOverdue =
    (Date.parse(`${parsedToday}T00:00:00.000Z`) -
      Date.parse(`${parsedDueDate}T00:00:00.000Z`)) /
    DAY_IN_MILLISECONDS;
  return daysOverdue >= 7 ? "invoice_overdue" : "invoice_due";
}

export function buildQuoteAcceptanceReminderMessage({
  clientName,
  quoteNumber,
  description,
  total,
  businessName,
}: {
  clientName: string;
  quoteNumber: string;
  description: string;
  total: string;
  businessName: string;
}): string {
  return `Hi ${clientName}, just following up on quote ${quoteNumber} for ${description} (${total}). Let me know if you’d like to go ahead or have any questions. Thanks, ${businessName}.`;
}

export function buildInvoiceReminderMessage({
  clientName,
  invoiceNumber,
  balance,
  dueDate,
  overdue,
  businessName,
}: {
  clientName: string;
  invoiceNumber: string;
  balance: string;
  dueDate: string;
  overdue: boolean;
  businessName: string;
}): string {
  const paymentStatus = overdue
    ? `is now 7 or more days overdue (due ${dueDate})`
    : `is due ${dueDate}`;
  return `Hi ${clientName}, a quick reminder that invoice ${invoiceNumber} for ${balance} ${paymentStatus}. Please let me know if you’ve already paid. Thanks, ${businessName}.`;
}

export function buildWhatsAppReminderUrl(phone: string, message: string): string {
  const trimmedPhone = phone.trim();
  const internationalPrefix = trimmedPhone.startsWith("+")
    ? "+"
    : trimmedPhone.startsWith("00")
      ? "00"
      : "";
  const digits = trimmedPhone.replace(/\D/g, "");
  const phoneDigits = internationalPrefix === "00" ? digits.slice(2) : digits;
  const recipient =
    internationalPrefix && phoneDigits ? `/${phoneDigits}` : "/";
  return `https://wa.me${recipient}?text=${encodeURIComponent(message)}`;
}
