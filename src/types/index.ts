import { ObjectId } from 'mongodb';

// Represents the incoming data from Bubble for an unlinked payment.
// Updated to explicitly list all possible fields based on your screenshot.
export interface UnlinkedPayment {
  _id: string;
  pincode?: string;
  'campaign-unique-id'?: string;
  ChargeID?: string;
  'Date Received'?: string; // Date comes as ISO string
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

// Represents the structure of a document in the 'businesses' collection
interface Address {
  street?: string;
  city?: string;
  state?: string;
  state_name?: string; // Added to match usage in reconcile route
  zipCode?: string;
  full_address?: string;
}

interface Contact {
  phone?: string;
  email?: string;
}

interface Campaign {
  pin_code: string;
  brand: string;
  mailed_on?: Date;
}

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
}

// Represents a potential match returned by the API
// All properties that might be missing are marked as allowing `null`.
export interface PotentialMatch {
  businessId: string;
  name: string | null;
  website: string | null;
  address: string | null;
  email: string | null;
  matchScore: number;
  matchReason: string;
}
