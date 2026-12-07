import test from "node:test";
import assert from "node:assert/strict";
import {
  buildInvoiceReminderMessage,
  buildQuoteAcceptanceReminderMessage,
  buildWhatsAppReminderUrl,
  getInvoiceReminderType,
  getQuoteAcceptanceReminderDate,
} from "./customer-reminders";

test("schedules quote reminders three Dublin calendar days after sending", () => {
  assert.equal(
    getQuoteAcceptanceReminderDate("2026-03-27T23:30:00.000Z"),
    "2026-03-30",
  );
  assert.equal(
    getQuoteAcceptanceReminderDate("2026-03-01T10:00:00.000Z", "2026-03-10"),
    "2026-03-10",
  );
  assert.equal(getQuoteAcceptanceReminderDate("invalid"), null);
});

test("uses the invoice due date and seven-day overdue threshold", () => {
  assert.equal(getInvoiceReminderType("2026-06-10", "2026-06-09"), null);
  assert.equal(getInvoiceReminderType("2026-06-10", "2026-06-10"), "invoice_due");
  assert.equal(getInvoiceReminderType("2026-06-10", "2026-06-16"), "invoice_due");
  assert.equal(getInvoiceReminderType("2026-06-10", "2026-06-17"), "invoice_overdue");
  assert.equal(getInvoiceReminderType("2026-02-30", "2026-03-10"), null);
});

test("creates concise WhatsApp reminder messages", () => {
  assert.match(
    buildQuoteAcceptanceReminderMessage({
      clientName: "Aoife",
      quoteNumber: "PQ-42",
      description: "Tap repair",
      total: "€123.00",
      businessName: "A. Plumbing",
    }),
    /quote PQ-42 for Tap repair \(€123\.00\)/,
  );
  assert.match(
    buildInvoiceReminderMessage({
      clientName: "Aoife",
      invoiceNumber: "INV-2026-000001",
      balance: "€50.00",
      dueDate: "10 Jun 2026",
      overdue: true,
      businessName: "A. Plumbing",
    }),
    /7 or more days overdue/,
  );
});

test("targets international WhatsApp numbers but leaves local formats selectable", () => {
  assert.equal(
    buildWhatsAppReminderUrl("+353 85 123 4567", "Hello there"),
    "https://wa.me/353851234567?text=Hello%20there",
  );
  assert.equal(
    buildWhatsAppReminderUrl("085 123 4567", "Hello there"),
    "https://wa.me/?text=Hello%20there",
  );
});
