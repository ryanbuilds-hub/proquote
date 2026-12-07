import Link from "next/link";
import { CustomerReminderActions } from "@/components/customer-reminder-actions";
import { requireWorkspace } from "@/lib/workspace";
import { formatEuro } from "@/lib/quotes";
import {
  formatInvoiceDate,
  getInvoiceBalance,
  parseInvoiceSnapshot,
  sumInvoicePayments,
} from "@/lib/invoices";
import {
  buildInvoiceReminderMessage,
  buildQuoteAcceptanceReminderMessage,
  buildWhatsAppReminderUrl,
  getInvoiceReminderType,
  getQuoteAcceptanceReminderDate,
  getTodayInDublin,
  type CustomerReminderType,
} from "@/lib/customer-reminders";
import {
  formatFollowUpDate,
  getFollowUpCutoff,
  getFollowUpState,
} from "@/lib/quote-follow-up";

export default async function DashboardPage() {
  const {
    supabase,
    business,
    subscription,
    isOwnerAccess,
    hasWorkspaceAccess,
  } = await requireWorkspace();
  let clientCount = 0;
  let quoteCount = 0;
  const today = getTodayInDublin();
  let followUpQuotes: {
    id: string;
    quote_number: string;
    description: string;
    total: number;
    follow_up_date: string;
  }[] = [];
  let customerReminders: {
    id: string;
    type: CustomerReminderType;
    clientName: string;
    title: string;
    detail: string;
    href: string;
    dueDate: string;
    whatsappUrl: string | null;
  }[] = [];

  if (hasWorkspaceAccess) {
    const followUpCutoff = getFollowUpCutoff(today);
    const [clients, quotes, followUps, sentQuotes, dueInvoices] = await Promise.all([
      supabase
        .from("clients")
        .select("id", { count: "exact", head: true })
        .eq("business_id", business.id)
        .is("archived_at", null),
      supabase
        .from("quotes")
        .select("id", { count: "exact", head: true })
        .eq("business_id", business.id),
      supabase
        .from("quotes")
        .select("id,quote_number,description,total,follow_up_date")
        .eq("business_id", business.id)
        .eq("status", "sent")
        .lte("follow_up_date", followUpCutoff)
        .order("follow_up_date", { ascending: true })
        .limit(8),
      supabase
        .from("quotes")
        .select("id,client_id,quote_number,description,total,status,sent_at,follow_up_date")
        .eq("business_id", business.id)
        .eq("status", "sent")
        .order("sent_at", { ascending: true })
        .limit(100),
      supabase
        .from("invoices")
        .select("id,quote_id,invoice_number,status,due_date,total,business_snapshot,client_snapshot,quote_snapshot")
        .eq("business_id", business.id)
        .eq("status", "sent")
        .lte("due_date", today)
        .order("due_date", { ascending: true })
        .limit(100),
    ]);
    if (clients.error) throw new Error(`Could not load client count: ${clients.error.message}`);
    if (quotes.error) throw new Error(`Could not load quote count: ${quotes.error.message}`);
    if (followUps.error) throw new Error(`Could not load quote reminders: ${followUps.error.message}`);
    if (sentQuotes.error) throw new Error(`Could not load sent quotes: ${sentQuotes.error.message}`);
    if (dueInvoices.error) throw new Error(`Could not load due invoices: ${dueInvoices.error.message}`);
    clientCount = clients.count ?? 0;
    quoteCount = quotes.count ?? 0;
    followUpQuotes = (followUps.data ?? []).filter(
      (quote): quote is typeof quote & { follow_up_date: string } =>
        quote.follow_up_date !== null,
    );

    const quoteRows = sentQuotes.data ?? [];
    const invoiceRows = dueInvoices.data ?? [];
    const quoteIds = quoteRows.map((quote) => quote.id);
    const invoiceIds = invoiceRows.map((invoice) => invoice.id);
    const clientIds = [...new Set(quoteRows.flatMap((quote) => quote.client_id ? [quote.client_id] : []))];
    const [clientsById, quoteReminderEvents, invoiceReminderEvents, payments] = await Promise.all([
      clientIds.length
        ? supabase
            .from("clients")
            .select("id,name,phone")
            .eq("business_id", business.id)
            .in("id", clientIds)
        : Promise.resolve({ data: [], error: null }),
      quoteIds.length
        ? supabase
            .from("customer_reminder_events")
            .select("quote_id,quote_sent_at")
            .eq("business_id", business.id)
            .eq("reminder_type", "quote_acceptance")
            .in("quote_id", quoteIds)
        : Promise.resolve({ data: [], error: null }),
      invoiceIds.length
        ? supabase
            .from("customer_reminder_events")
            .select("invoice_id,reminder_type")
            .eq("business_id", business.id)
            .in("invoice_id", invoiceIds)
        : Promise.resolve({ data: [], error: null }),
      invoiceIds.length
        ? supabase
            .from("invoice_payments")
            .select("invoice_id,amount")
            .eq("business_id", business.id)
            .in("invoice_id", invoiceIds)
        : Promise.resolve({ data: [], error: null }),
    ]);
    if (clientsById.error) throw new Error(`Could not load reminder clients: ${clientsById.error.message}`);
    if (quoteReminderEvents.error) throw new Error(`Could not load quote reminder history: ${quoteReminderEvents.error.message}`);
    if (invoiceReminderEvents.error) throw new Error(`Could not load invoice reminder history: ${invoiceReminderEvents.error.message}`);
    if (payments.error) throw new Error(`Could not load invoice payment totals: ${payments.error.message}`);

    const clientById = new Map((clientsById.data ?? []).map((client) => [client.id, client]));
    const paymentTotals = new Map<string, number>();
    for (const payment of payments.data ?? []) {
      paymentTotals.set(
        payment.invoice_id,
        sumInvoicePayments([
          paymentTotals.get(payment.invoice_id) ?? 0,
          Number(payment.amount),
        ]),
      );
    }

    for (const quote of quoteRows) {
      if (!quote.sent_at) continue;
      const dueDate = getQuoteAcceptanceReminderDate(quote.sent_at, quote.follow_up_date);
      if (!dueDate || dueDate > today) continue;
      const alreadyRecorded = (quoteReminderEvents.data ?? []).some(
        (event) =>
          event.quote_id === quote.id &&
          event.quote_sent_at !== null &&
          Date.parse(event.quote_sent_at) === Date.parse(quote.sent_at!),
      );
      if (alreadyRecorded) continue;

      const client = quote.client_id ? clientById.get(quote.client_id) : undefined;
      const whatsappUrl = client
        ? buildWhatsAppReminderUrl(
            client.phone,
            buildQuoteAcceptanceReminderMessage({
              clientName: client.name,
              quoteNumber: quote.quote_number,
              description: quote.description,
              total: formatEuro(Number(quote.total)),
              businessName: business.name,
            }),
          )
        : null;
      customerReminders.push({
        id: quote.id,
        type: "quote_acceptance",
        clientName: client?.name ?? "Client not linked",
        title: `Quote ${quote.quote_number}`,
        detail: `${quote.description} · ${formatEuro(Number(quote.total))}`,
        href: `/quotes/${quote.id}`,
        dueDate,
        whatsappUrl,
      });
    }

    for (const invoice of invoiceRows) {
      const reminderType = getInvoiceReminderType(invoice.due_date, today);
      if (!reminderType) continue;
      const alreadyRecorded = (invoiceReminderEvents.data ?? []).some(
        (event) => event.invoice_id === invoice.id && event.reminder_type === reminderType,
      );
      if (alreadyRecorded) continue;

      const amountPaid = paymentTotals.get(invoice.id) ?? 0;
      const balance = getInvoiceBalance(Number(invoice.total), amountPaid);
      if (balance <= 0) continue;
      const snapshot = parseInvoiceSnapshot({
        business: invoice.business_snapshot,
        client: invoice.client_snapshot,
        quote: invoice.quote_snapshot,
      });
      const client = snapshot.client;
      const whatsappUrl = client
        ? buildWhatsAppReminderUrl(
            client.phone,
            buildInvoiceReminderMessage({
              clientName: client.name,
              invoiceNumber: invoice.invoice_number,
              balance: formatEuro(balance),
              dueDate: formatInvoiceDate(invoice.due_date),
              overdue: reminderType === "invoice_overdue",
              businessName: business.name,
            }),
          )
        : null;
      customerReminders.push({
        id: invoice.id,
        type: reminderType,
        clientName: client?.name ?? "Client details unavailable",
        title: `Invoice ${invoice.invoice_number}`,
        detail: `${snapshot.quote.description} · ${formatEuro(balance)} outstanding`,
        href: `/invoices/${invoice.id}`,
        dueDate: invoice.due_date,
        whatsappUrl,
      });
    }
    customerReminders.sort((left, right) => left.dueDate.localeCompare(right.dueDate));
  }
  const profileComplete =
    business.name !== "My Trade Business" && Boolean(business.email);
  const steps = [
    {
      number: "01",
      label: "Set up your business",
      detail: "Add the details that appear on every quote.",
      href: "/settings",
      action: profileComplete ? "Review profile" : "Add details",
      complete: profileComplete,
    },
    {
      number: "02",
      label: "Save your first client",
      detail: "Keep customer contacts together in one private directory.",
      href: hasWorkspaceAccess ? "/clients" : "/billing",
      action: hasWorkspaceAccess ? (clientCount ? "Open clients" : "Add a client") : "Activate access",
      complete: clientCount > 0,
    },
    {
      number: "03",
      label: "Create your first quote",
      detail: "Price labour, materials and VAT, then share the estimate.",
      href: hasWorkspaceAccess ? "/quotes/new" : "/billing",
      action: hasWorkspaceAccess ? (quoteCount ? "New quote" : "Build a quote") : "Activate access",
      complete: quoteCount > 0,
    },
  ];

  return (
    <div className="page-content">
      <header className="dashboard-hero">
        <div>
          <p className="hero-kicker"><span className="hero-spark">✦</span> YOUR PROQUOTE WORKSPACE</p>
          <h1>Good work starts<br />with a clear quote.</h1>
          <p>Welcome back, {business.name}. Your clients, job details and quotes are all in one place.</p>
          <div className="hero-actions">
            <Link className="button button-primary" href={hasWorkspaceAccess ? "/quotes/new" : "/billing"}>
              Create a quote <span aria-hidden="true">→</span>
            </Link>
            <Link className="hero-text-link" href={hasWorkspaceAccess ? "/clients" : "/billing"}>
              Browse clients <span aria-hidden="true">↗</span>
            </Link>
          </div>
        </div>
        <div className="hero-illustration" aria-hidden="true">
          <div className="hero-orbit orbit-one" />
          <div className="hero-orbit orbit-two" />
          <div className="quote-preview">
            <div className="preview-top"><span className="preview-logo">P</span><span className="preview-lines"><i /><i /></span><span className="preview-dot" /></div>
            <span className="preview-label">JOB ESTIMATE</span>
            <strong>Kitchen tap<br />replacement</strong>
            <div className="preview-rule" />
            <div className="preview-row"><span>Labour &amp; materials</span><b>€343.50</b></div>
            <div className="preview-total"><span>TOTAL</span><strong>€389.87</strong></div>
            <span className="preview-chip"><span /> Ready to share</span>
          </div>
          <span className="hero-floating floating-one">✓ Client saved</span>
          <span className="hero-floating floating-two">€ Quote ready</span>
        </div>
      </header>

      {!hasWorkspaceAccess && (
        <section className="notice notice-warm">
          <div>
            <h2>Activate your ProQuote workspace</h2>
            <p>
              Your client list and saved quotes unlock when Stripe confirms an active
              subscription. Your business profile is ready to finish in the meantime.
            </p>
            <p className="muted">
              Subscription status: <strong>{subscription?.status ?? "not subscribed"}</strong>
            </p>
          </div>
          <Link className="button button-primary" href="/billing">Choose monthly plan</Link>
        </section>
      )}

      <section className="stat-grid">
        <article className="stat-card">
          <span className="stat-icon client-icon" aria-hidden="true">C</span>
          <span className="muted">Active clients</span>
          <strong>{hasWorkspaceAccess ? clientCount : "—"}</strong>
          <Link href={hasWorkspaceAccess ? "/clients" : "/billing"}>Open client directory</Link>
        </article>
        <article className="stat-card">
          <span className="stat-icon quote-icon" aria-hidden="true">Q</span>
          <span className="muted">Saved quotes</span>
          <strong>{hasWorkspaceAccess ? quoteCount : "—"}</strong>
          <Link href={hasWorkspaceAccess ? "/quotes" : "/billing"}>View quote history</Link>
        </article>
        <article className="stat-card">
          <span className="stat-icon billing-icon" aria-hidden="true">£</span>
          <span className="muted">Subscription</span>
          <strong className="stat-status">
            {isOwnerAccess ? "Owner access" : subscription?.status ?? "Not active"}
          </strong>
          <Link href="/billing">Manage subscription</Link>
        </article>
      </section>

      {hasWorkspaceAccess && (
        <section className="panel follow-up-panel" aria-labelledby="follow-up-heading">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Stay on top of quotes</p>
              <h2 id="follow-up-heading">Follow-up reminders</h2>
              <p className="muted">Sent quotes due today, overdue, or due in the next seven days.</p>
            </div>
          </div>
          {followUpQuotes.length === 0 ? (
            <p className="empty-inline">No quote follow-ups due in the next seven days.</p>
          ) : (
            <div className="follow-up-list">
              {followUpQuotes.map((quote) => {
                const state = getFollowUpState(quote.follow_up_date, today);
                const stateLabel =
                  state === "overdue"
                    ? "Overdue"
                    : state === "today"
                      ? "Due today"
                      : `Due ${formatFollowUpDate(quote.follow_up_date)}`;
                return (
                  <Link
                    className={`follow-up-item follow-up-${state}`}
                    href={`/quotes/${quote.id}`}
                    key={quote.id}
                  >
                    <span className="follow-up-item-copy">
                      <strong>{quote.description}</strong>
                      <span>{quote.quote_number} · {formatEuro(Number(quote.total))}</span>
                    </span>
                    <span className="follow-up-item-date">
                      <span className="badge">{stateLabel}</span>
                      <time dateTime={quote.follow_up_date}>
                        {formatFollowUpDate(quote.follow_up_date)}
                      </time>
                    </span>
                  </Link>
                );
              })}
            </div>
          )}
        </section>
      )}

      {hasWorkspaceAccess && (
        <section className="panel customer-reminders-panel" aria-labelledby="customer-reminders-heading">
          <div className="section-heading">
            <div>
              <p className="eyebrow">WhatsApp follow-ups</p>
              <h2 id="customer-reminders-heading">Customer reminders</h2>
              <p className="muted">
                Quotes: after three days or your chosen follow-up date. Invoices: on the due date
                and after seven overdue days. Open each message in WhatsApp, send it yourself,
                then record it here.
              </p>
            </div>
          </div>
          {customerReminders.length === 0 ? (
            <p className="empty-inline">No customer reminders need sending today.</p>
          ) : (
            <div className="customer-reminder-list">
              {customerReminders.map((reminder) => {
                const label =
                  reminder.type === "quote_acceptance"
                    ? "Quote awaiting a response"
                    : reminder.type === "invoice_due"
                      ? "Payment due"
                      : "7+ days overdue";
                return (
                  <article className="customer-reminder-item" key={`${reminder.type}-${reminder.id}`}>
                    <div className="customer-reminder-copy">
                      <span className="badge">{label}</span>
                      <h3><Link href={reminder.href}>{reminder.title}</Link></h3>
                      <p>{reminder.clientName} · {reminder.detail}</p>
                      <time dateTime={reminder.dueDate}>
                        {reminder.type === "quote_acceptance"
                          ? `Reminder due ${formatFollowUpDate(reminder.dueDate)}`
                          : `Invoice due ${formatInvoiceDate(reminder.dueDate)}`}
                      </time>
                    </div>
                    {reminder.whatsappUrl ? (
                      <CustomerReminderActions
                        targetId={reminder.id}
                        reminderType={reminder.type}
                        whatsappUrl={reminder.whatsappUrl}
                      />
                    ) : (
                      <p className="customer-reminder-contact-note">
                        Link a client to this record before preparing a reminder.
                      </p>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      <section className="getting-started">
        <div className="getting-started-heading">
          <div>
            <p className="eyebrow">A quick tour</p>
            <h2>Your next steps</h2>
            <p className="muted">Three simple steps to get your workspace ready.</p>
          </div>
          <span className="progress-label">
            {steps.filter((step) => step.complete).length} of 3 complete
          </span>
        </div>
        <div className="step-grid">
          {steps.map((step) => (
            <article className={`step-card${step.complete ? " step-complete" : ""}`} key={step.number}>
              <span className="step-number">{step.complete ? "✓" : step.number}</span>
              <div className="step-copy">
                <h3>{step.label}</h3>
                <p>{step.detail}</p>
                <Link href={step.href}>
                  {step.action} <span aria-hidden="true">→</span>
                </Link>
              </div>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
