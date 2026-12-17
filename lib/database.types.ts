import type { QuoteStatus } from "@/lib/quote-status";

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

type Table<Row, Insert, Update = Partial<Insert>> = {
  Row: Row;
  Insert: Insert;
  Update: Update;
  Relationships: [];
};

export type Database = {
  public: {
    Tables: {
      businesses: Table<
        {
          id: string;
          owner_id: string;
          name: string;
          email: string;
          phone: string;
          address: string;
          vat_number: string;
          logo_path: string | null;
          is_suspended: boolean;
          created_at: string;
          updated_at: string;
        },
        {
          id?: string;
          owner_id: string;
          name: string;
          email?: string;
          phone?: string;
          address?: string;
          vat_number?: string;
          logo_path?: string | null;
        }
      >;
      clients: Table<
        {
          id: string;
          business_id: string;
          name: string;
          email: string;
          phone: string;
          address: string;
          notes: string;
          archived_at: string | null;
          created_at: string;
          updated_at: string;
        },
        {
          id?: string;
          business_id: string;
          name: string;
          email?: string;
          phone?: string;
          address?: string;
          notes?: string;
          archived_at?: string | null;
        }
      >;
      quotes: Table<
        {
          id: string;
          business_id: string;
          client_id: string | null;
          quote_number: string;
          description: string;
          hours: number;
          hourly_rate: number;
          call_out_fee: number;
          vat_rate: number;
          materials: Json;
          materials_markup: number;
          subtotal: number;
          vat_amount: number;
          total: number;
          status: QuoteStatus;
          follow_up_date: string | null;
          sent_at: string | null;
          created_at: string;
          updated_at: string;
        },
        {
          id?: string;
          business_id: string;
          client_id?: string | null;
          quote_number: string;
          description: string;
          hours: number;
          hourly_rate: number;
          call_out_fee: number;
          vat_rate: number;
          materials: Json;
          materials_markup: number;
          subtotal: number;
          vat_amount: number;
          total: number;
          status?: QuoteStatus;
          follow_up_date?: string | null;
          sent_at?: string | null;
        }
      >;
      customer_reminder_events: Table<
        {
          id: string;
          business_id: string;
          client_id: string | null;
          quote_id: string | null;
          invoice_id: string | null;
          quote_sent_at: string | null;
          reminder_type: "quote_acceptance" | "invoice_due" | "invoice_overdue";
          recorded_by: string;
          created_at: string;
        },
        {
          id?: string;
          business_id: string;
          client_id?: string | null;
          quote_id?: string | null;
          invoice_id?: string | null;
          quote_sent_at?: string | null;
          reminder_type: "quote_acceptance" | "invoice_due" | "invoice_overdue";
          recorded_by: string;
          created_at?: string;
        }
      >;
      invoices: Table<
        {
          id: string;
          business_id: string;
          quote_id: string;
          invoice_number: string;
          status: "draft" | "sent";
          issued_on: string;
          due_date: string;
          deposit_required: number;
          subtotal: number;
          vat_amount: number;
          total: number;
          business_snapshot: Json;
          client_snapshot: Json | null;
          quote_snapshot: Json;
          created_at: string;
          updated_at: string;
        },
        {
          id?: string;
          business_id: string;
          quote_id: string;
          invoice_number: string;
          status?: "draft" | "sent";
          issued_on?: string;
          due_date: string;
          deposit_required?: number;
          subtotal: number;
          vat_amount: number;
          total: number;
          business_snapshot: Json;
          client_snapshot?: Json | null;
          quote_snapshot: Json;
        }
      >;
      scheduled_jobs: Table<
        {
          id: string;
          business_id: string;
          quote_id: string;
          scheduled_date: string;
          scheduled_time: string;
          status: "scheduled" | "in_progress" | "completed" | "cancelled";
          created_at: string;
          updated_at: string;
        },
        {
          id?: string;
          business_id: string;
          quote_id: string;
          scheduled_date: string;
          scheduled_time: string;
          status?: "scheduled" | "in_progress" | "completed" | "cancelled";
        }
      >;
      icloud_calendar_connections: Table<
        {
          business_id: string;
          credential_ciphertext: string;
          calendar_url: string;
          calendar_name: string;
          sync_status: "pending" | "connected" | "error";
          last_synced_at: string | null;
          last_error_code: string | null;
          next_attempt_at: string;
          scan_after_job_id: string | null;
          failure_count: number;
          lease_token: string | null;
          lease_until: string | null;
          created_at: string;
          updated_at: string;
        },
        {
          business_id: string;
          credential_ciphertext: string;
          calendar_url: string;
          calendar_name?: string;
          sync_status?: "pending" | "connected" | "error";
          last_synced_at?: string | null;
          last_error_code?: string | null;
          next_attempt_at?: string;
          scan_after_job_id?: string | null;
          failure_count?: number;
          lease_token?: string | null;
          lease_until?: string | null;
        }
      >;
      icloud_calendar_events: Table<
        {
          business_id: string;
          scheduled_job_id: string;
          event_url: string | null;
          event_etag: string | null;
          last_synced_date: string | null;
          last_synced_time: string | null;
          sync_status: "pending" | "creating" | "synced" | "review_deleted" | "review_conflict" | "review_locked" | "review_unsupported" | "error";
          last_error_code: string | null;
          updated_at: string;
        },
        {
          business_id: string;
          scheduled_job_id: string;
          event_url?: string | null;
          event_etag?: string | null;
          last_synced_date?: string | null;
          last_synced_time?: string | null;
          sync_status?: "pending" | "creating" | "synced" | "review_deleted" | "review_conflict" | "review_locked" | "review_unsupported" | "error";
          last_error_code?: string | null;
        }
      >;
      google_calendar_connections: Table<
        Omit<Database["public"]["Tables"]["icloud_calendar_connections"]["Row"], "calendar_url"> & { calendar_id: string },
        Omit<Database["public"]["Tables"]["icloud_calendar_connections"]["Insert"], "calendar_url"> & { calendar_id: string }
      >;
      google_calendar_events: Table<
        Omit<Database["public"]["Tables"]["icloud_calendar_events"]["Row"], "event_url"> & { event_id: string },
        Omit<Database["public"]["Tables"]["icloud_calendar_events"]["Insert"], "event_url"> & { event_id: string }
      >;
      invoice_payments: Table<
        {
          id: string;
          business_id: string;
          invoice_id: string;
          amount: number;
          paid_on: string;
          method: "cash" | "bank_transfer" | "card" | "other";
          note: string;
          created_at: string;
        },
        {
          id?: string;
          business_id: string;
          invoice_id: string;
          amount: number;
          paid_on?: string;
          method: "cash" | "bank_transfer" | "card" | "other";
          note?: string;
        }
      >;
      subscriptions: Table<
        {
          id: string;
          business_id: string;
          stripe_customer_id: string | null;
          stripe_subscription_id: string | null;
          stripe_price_id: string | null;
          status: string;
          current_period_end: string | null;
          cancel_at_period_end: boolean;
          created_at: string;
          updated_at: string;
        },
        {
          id?: string;
          business_id: string;
          stripe_customer_id?: string | null;
          stripe_subscription_id?: string | null;
          stripe_price_id?: string | null;
          status?: string;
          current_period_end?: string | null;
          cancel_at_period_end?: boolean;
        }
      >;
    };
    Views: { [_ in never]: never };
    Functions: {
      claim_google_calendar_work: {
        Args: { p_lease_token: string };
        Returns: { business_id: string; credential_ciphertext: string; calendar_id: string; scan_after_job_id: string | null }[];
      };
      finish_google_calendar_work: Database["public"]["Functions"]["finish_icloud_calendar_work"];
      advance_google_calendar_work: Database["public"]["Functions"]["advance_icloud_calendar_work"];
      fetch_google_calendar_work: Database["public"]["Functions"]["fetch_icloud_calendar_work"];
      google_calendar_lease_is_eligible: Database["public"]["Functions"]["icloud_calendar_lease_is_eligible"];
      ensure_google_visit_link: Database["public"]["Functions"]["ensure_icloud_visit_link"];
      apply_google_visit_operation: Database["public"]["Functions"]["apply_icloud_visit_operation"];
      claim_icloud_calendar_work: {
        Args: { p_lease_token: string };
        Returns: { business_id: string; credential_ciphertext: string; calendar_url: string; scan_after_job_id: string | null }[];
      };
      finish_icloud_calendar_work: {
        Args: { p_business_id: string; p_lease_token: string; p_error_code?: string | null; p_more?: boolean };
        Returns: boolean;
      };
      advance_icloud_calendar_work: {
        Args: { p_business_id: string; p_lease_token: string; p_job_id: string };
        Returns: boolean;
      };
      fetch_icloud_calendar_work: {
        Args: { p_business_id: string; p_lease_token: string; p_after?: string | null };
        Returns: {
          id: string;
          quote_id: string;
          scheduled_date: string;
          scheduled_time: string;
          status: "scheduled" | "in_progress" | "completed" | "cancelled";
          updated_at: string;
          quote_number: string;
          description: string;
          client_name: string;
          link_status: "pending" | "creating" | "synced" | "review_deleted" | "review_conflict" | "review_locked" | "review_unsupported" | "error" | null;
          last_synced_date: string | null;
          last_synced_time: string | null;
        }[];
      };
      icloud_calendar_lease_is_eligible: {
        Args: { p_business_id: string; p_lease_token: string };
        Returns: boolean;
      };
      ensure_icloud_visit_link: {
        Args: { p_business_id: string; p_job_id: string; p_lease_token: string };
        Returns: boolean;
      };
      apply_icloud_visit_operation: {
        Args: {
          p_business_id: string;
          p_job_id: string;
          p_lease_token: string;
          p_expected_updated_at: string;
          p_expected_link_status: string;
          p_operation: string;
          p_date?: string | null;
          p_time?: string | null;
          p_etag?: string | null;
          p_reason?: string | null;
        };
        Returns: boolean;
      };
      current_business_id: { Args: Record<string, never>; Returns: string | null };
      has_active_subscription: { Args: Record<string, never>; Returns: boolean };
      is_platform_admin: { Args: Record<string, never>; Returns: boolean };
      set_business_suspension: {
        Args: { p_business_id: string; p_suspended: boolean };
        Returns: undefined;
      };
      create_invoice_from_accepted_quote: {
        Args: {
          p_quote_id: string;
          p_due_date: string;
          p_deposit_required: number;
        };
        Returns: string;
      };
      set_invoice_status: {
        Args: { p_invoice_id: string; p_status: "sent" };
        Returns: undefined;
      };
    };
    Enums: { [_ in never]: never };
    CompositeTypes: { [_ in never]: never };
  };
};
