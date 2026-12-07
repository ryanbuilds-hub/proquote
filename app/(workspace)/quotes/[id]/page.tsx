import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { QuoteDetailActions } from "@/components/quote-detail-actions";
import { InvoiceConversion } from "@/components/invoice-conversion";
import { QuoteJobScheduling } from "@/components/job-scheduling";
import {
  CustomerReminderActions,
  CustomerReminderHistory,
} from "@/components/customer-reminder-actions";
import { buildQuoteText, calculateQuote, formatEuro, parseMaterials } from "@/lib/quotes";
import {
  buildQuoteAcceptanceReminderMessage,
  buildWhatsAppReminderUrl,
  getQuoteAcceptanceReminderDate,
  getTodayInDublin,
} from "@/lib/customer-reminders";
import { requireWorkspace } from "@/lib/workspace";

export default async function QuoteDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const { supabase, business, hasWorkspaceAccess } = await requireWorkspace();
  if (!hasWorkspaceAccess) redirect("/billing?required=1");

  const { data: quote, error } = await supabase
    .from("quotes")
    .select("*")
    .eq("id", id)
    .eq("business_id", business.id)
    .maybeSingle();
  if (error) throw new Error(`Could not load quote: ${error.message}`);
  if (!quote) notFound();

  const { data: existingInvoice, error: invoiceError } = await supabase
    .from("invoices")
    .select("id,invoice_number")
    .eq("business_id", business.id)
    .eq("quote_id", quote.id)
    .maybeSingle();
  if (invoiceError) throw new Error(`Could not check for an invoice: ${invoiceError.message}`);

  const { data: existingJob, error: jobError } = await supabase
    .from("scheduled_jobs")
    .select("id,scheduled_date,scheduled_time,status")
    .eq("business_id", business.id)
    .eq("quote_id", quote.id)
    .maybeSingle();
  if (jobError) throw new Error(`Could not check for a scheduled visit: ${jobError.message}`);

  const clientResult = quote.client_id
    ? await supabase
        .from("clients")
        .select("id,name,email,phone,address")
        .eq("id", quote.client_id)
        .eq("business_id", business.id)
        .maybeSingle()
    : { data: null, error: null };
  if (clientResult.error) {
    throw new Error(`Could not load quote client: ${clientResult.error.message}`);
  }

  const { data: reminderEvents, error: reminderEventsError } = await supabase
    .from("customer_reminder_events")
    .select("id,reminder_type,created_at,quote_sent_at")
    .eq("business_id", business.id)
    .eq("quote_id", quote.id)
    .order("created_at", { ascending: false })
    .limit(10);
  if (reminderEventsError) {
    throw new Error(`Could not load customer reminder history: ${reminderEventsError.message}`);
  }

  const quoteReminderDate =
    quote.status === "sent" && quote.sent_at
      ? getQuoteAcceptanceReminderDate(quote.sent_at, quote.follow_up_date)
      : null;
  const quoteReminderDue = Boolean(quoteReminderDate && quoteReminderDate <= getTodayInDublin());
  const quoteReminderAlreadyRecorded = (reminderEvents ?? []).some(
    (event) =>
      event.reminder_type === "quote_acceptance" &&
      event.quote_sent_at !== null &&
      Date.parse(event.quote_sent_at) === Date.parse(quote.sent_at ?? ""),
  );
  const quoteReminderUrl =
    quoteReminderDue && !quoteReminderAlreadyRecorded && clientResult.data
      ? buildWhatsAppReminderUrl(
          clientResult.data.phone,
          buildQuoteAcceptanceReminderMessage({
            clientName: clientResult.data.name,
            quoteNumber: quote.quote_number,
            description: quote.description,
            total: formatEuro(Number(quote.total)),
            businessName: business.name,
          }),
        )
      : null;

  const materials = parseMaterials(quote.materials);
  const businessLogoUrl = business.logo_path
    ? supabase.storage.from("business-logos").getPublicUrl(business.logo_path).data.publicUrl
    : null;
  const input = {
    description: quote.description,
    hours: Number(quote.hours),
    hourlyRate: Number(quote.hourly_rate),
    callOutFee: Number(quote.call_out_fee),
    vatRate: Number(quote.vat_rate),
    materialsMarkup: Number(quote.materials_markup),
    materials,
  };
  const calculation = calculateQuote(input);
  const quoteText = buildQuoteText(
    {
      name: business.name,
      phone: business.phone,
      email: business.email,
      address: business.address,
      vat_number: business.vat_number,
    },
    input,
    calculation,
    clientResult.data?.name,
  );
  const visibleMaterials = materials.filter((material) => material.name || material.cost);
  const statusClass = `quote-status-${quote.status}`;
  const quoteLocked = Boolean(existingInvoice || existingJob);

  return (
    <div className="page-content quote-detail-page">
      <nav className="breadcrumbs" aria-label="Breadcrumb">
        <Link href="/quotes">Quotes</Link><span aria-hidden="true">/</span><span>{quote.quote_number}</span>
      </nav>

      <header className="quote-detail-heading">
        <div>
          <p className="eyebrow">Saved quote</p>
          <h1>{quote.description}</h1>
          <p className="muted">
            {quote.quote_number} · Created {new Date(quote.created_at).toLocaleDateString("en-IE")}
          </p>
        </div>
        <span className={`badge ${statusClass}`}>{quote.status}</span>
      </header>

      <div className="quote-detail-layout">
        <div className="quote-detail-main">
          <section className="print-only quote-print-business" aria-label="Business details">
            {businessLogoUrl && (
              <img
                className="quote-print-logo"
                src={businessLogoUrl}
                alt={`${business.name} logo`}
              />
            )}
            <h2>{business.name}</h2>
            <p>
              {[business.phone, business.email, business.address]
                .filter(Boolean)
                .join(" · ")}
            </p>
            {business.vat_number && <p>VAT no: {business.vat_number}</p>}
          </section>

          {clientResult.data ? (
            <section className="panel detail-client-card">
              <div className="detail-section-heading">
                <span className="detail-icon" aria-hidden="true">C</span>
                <div><p className="eyebrow">Prepared for</p><h2>{clientResult.data.name}</h2></div>
              </div>
              <div className="client-contact-grid">
                {clientResult.data.email && <p><span>Email</span><strong>{clientResult.data.email}</strong></p>}
                {clientResult.data.phone && <p><span>Phone</span><strong>{clientResult.data.phone}</strong></p>}
                {clientResult.data.address && <p className="contact-address"><span>Address</span><strong>{clientResult.data.address}</strong></p>}
              </div>
            </section>
          ) : (
            <section className="panel detail-client-card unassigned-client">
              <div className="detail-section-heading">
                <span className="detail-icon" aria-hidden="true">↗</span>
                <div><p className="eyebrow">Job</p><h2>No client linked</h2></div>
              </div>
              <p className="muted">This saved quote was created without selecting a client.</p>
            </section>
          )}

          <section className="panel detail-breakdown">
            <div className="section-heading">
              <div><p className="eyebrow">Price breakdown</p><h2>What’s included</h2></div>
            </div>
            <div className="detail-line"><span>Labour · {input.hours} hours at {formatEuro(input.hourlyRate)}/hr</span><strong>{formatEuro(calculation.labour)}</strong></div>
            {input.callOutFee > 0 && (
              <div className="detail-line"><span>Call-out fee</span><strong>{formatEuro(input.callOutFee)}</strong></div>
            )}
            {visibleMaterials.length > 0 && (
              <div className="detail-materials">
                <div className="detail-materials-heading"><span>Materials · {input.materialsMarkup}% markup</span><strong>{formatEuro(calculation.materialsTotal)}</strong></div>
                {visibleMaterials.map((material, index) => (
                  <div className="detail-material-line" key={`${material.name}-${index}`}>
                    <span>{material.name || "Material"}</span><span>{formatEuro(material.cost)}</span>
                  </div>
                ))}
              </div>
            )}
            <div className="detail-subtotal"><span>Subtotal</span><strong>{formatEuro(calculation.subtotal)}</strong></div>
            {input.vatRate > 0 && (
              <div className="detail-line detail-vat"><span>VAT · {input.vatRate}%</span><strong>{formatEuro(calculation.vatAmount)}</strong></div>
            )}
            <div className="detail-total"><span>Total quote</span><strong>{formatEuro(Number(quote.total))}</strong></div>
            <p className="note">Check the VAT rate that applies to your work with Revenue.</p>
          </section>
        </div>

        <aside className="quote-detail-side">
          <section className="panel">
            <p className="eyebrow">Quote actions</p>
            <h2>Keep things moving</h2>
            <p className="muted">Update where this quote is at, or send the breakdown to your customer.</p>
            {!quoteLocked && (
              <Link className="button button-secondary button-full edit-quote-link" href={`/quotes/${quote.id}/edit`}>
                Edit quote
              </Link>
            )}
            <QuoteJobScheduling
              quoteId={quote.id}
              quoteAccepted={quote.status === "accepted"}
              existingJob={existingJob}
            />
            {quoteReminderDue && !quoteReminderAlreadyRecorded && (
              <div className="customer-reminder-prompt">
                <h3>Follow up on this quote</h3>
                <p className="muted">
                  The customer hasn’t accepted or declined yet. Send a WhatsApp reminder, then record it.
                </p>
                {quoteReminderUrl ? (
                  <CustomerReminderActions
                    targetId={quote.id}
                    reminderType="quote_acceptance"
                    whatsappUrl={quoteReminderUrl}
                  />
                ) : (
                  <p className="customer-reminder-contact-note">
                    Link a client to this quote before preparing a reminder.
                  </p>
                )}
              </div>
            )}
            <InvoiceConversion
              quoteId={quote.id}
              quoteTotal={Number(quote.total)}
              quoteAccepted={quote.status === "accepted"}
              dueDateDefault={new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)}
              existingInvoice={existingInvoice}
            />
            <QuoteDetailActions
              quoteId={quote.id}
              quoteNumber={quote.quote_number}
              currentStatus={quote.status}
              currentFollowUpDate={quote.follow_up_date}
              canChangeStatus={!quoteLocked}
              canChangeFollowUpDate={!quoteLocked}
              quoteText={quoteText}
            />
            <p className="note pdf-help">
              Choose “Save as PDF” in the print options, then attach the saved file to WhatsApp or email.
            </p>
          </section>
          <Link className="button button-outline button-full detail-back-button" href="/quotes">
            ← Back to all quotes
          </Link>
        </aside>
      </div>
      <CustomerReminderHistory events={reminderEvents ?? []} />
    </div>
  );
}
