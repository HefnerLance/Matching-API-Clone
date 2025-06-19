import { ObjectId } from 'mongodb';

// Represents the incoming data from Bubble for an unlinked payment
export interface UnlinkedPayment {
  name?: string;
  website?: string;
  address?: string;
  phone?: string;
  email?: string;
  pin_code?: string; // Added pin_code for matching
}

// --- Represents the structure of a document in the 'businesses' collection ---
interface Address {
  street?: string;
  city?: string;
  state?: string;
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
  website?: string;
  address: Address;
  contact: Contact;
  campaign_list: Campaign[];
  // Other fields
}

// Represents a potential match returned by the API
export interface PotentialMatch {
  businessId: string;
  name: string;
  website?: string;
  address?: string; // Will use full_address here
  email?: string;
  matchScore: number;
  matchReason: string;
}
