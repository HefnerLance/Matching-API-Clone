import { ObjectId } from 'mongodb';

// Represents the incoming data from Bubble for an unlinked payment.
// This is based on the fields available in your Bubble 'payments' data type.
export interface UnlinkedPayment {
  _id: string;
  pincode?: string;
  'campaign-unique-id'?: string;
  ChargeID?: string;
  'Date Received'?: string;
  Email?: string;
  'expiration_date'?: string;
  'last 4 of CC number'?: number;
  payment_type?: string;
  reconciled?: boolean;
  'refund-charge-id'?: string;
  Refunded?: boolean;
  'term_in_years'?: number;
  Website?: string;
  payment_amount?: number;
  'RELATION ID TO WEBSITE'?: string;
  brand?: string;
  'Public business id'?: string;
  'billing address'?: string;
  'billing state'?: string;
  'billing city'?: string;
  'billing zip'?: string;
  'Created Date'?: string;
}

// Represents the structure of the nested 'address' object in a business document.
interface Address {
  street?: string;
  city?: string;
  state?: string;
  state_name?: string;
  zipCode?: string;
  full_address?: string;
}

// Represents the structure of the nested 'contact' object in a business document.
interface Contact {
  phone?: string;
  email?: string;
}

// Represents the structure of a single campaign in the 'campaign_list' array.
interface Campaign {
  pin_code: string;
  brand: string;
  mailed_on?: Date;
}

// Represents the main structure of a document in your 'business' collection.
export interface Business {
  _id: ObjectId;
  name: string;
  business_id?: number;
  website?: string;
  address: Address;
  contact: Contact;
  campaign_list: Campaign[];
  public_id?: string;
  google_id?: string;
  active?: boolean;
  paid_listing?: boolean; // Corrected typo
}

// Defines the structure of an item in the detailed score breakdown.
export interface ScoreBreakdownItem {
  field: string;
  value: any;
  weight: number;
  matched: boolean;
}

// Represents a final potential match returned by the API to your Bubble UI.
export interface PotentialMatch {
  businessId: string;
  name: string | null;
  website: string | null;
  address: string | null;
  email: string | null;
  public_id: string | null;
  matchScore: number;
  matchReason: string;
  linkedPaymentsCount: number;
  campaignPinCode: string;
  campaignMailDate: string | null;
  scoreBreakdown: ScoreBreakdownItem[];
}

// --- NEW: Types for the Auditing System ---

// Represents an entry in the actor_history array.
export interface ActorHistory {
    actor_id: string;
    at: Date;
}

// Represents the structure of a document in the 'audit_staging' collection.
// It includes all fields from the Business, plus new audit-specific fields.
export interface AuditDocument extends Business {
    flagged_at: Date;
    flags: string[];
    source: string;
    last_audited_at: Date;
    actor_history: ActorHistory[];
    actor_id: string;
    status: string;
    paid_listing?: boolean; // Corrected typo
}
export interface MappedPaymentData {
  payment_id: string;
  payment_amount?: number;
  payment_type?: string;
  payment_date?: string | Date;
  transaction_id?: string;
  email?: string;
  billing_address?: {
    street?: string;
    city?: string;
    state?: string;
    zipCode?: string;
  };
}
export interface ReconciliationBody {
  paymentId: string;
  businessId: string;
  pincode: string;
}
