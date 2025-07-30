import fetch from 'node-fetch';
import { ObjectId } from 'mongodb';
import * as config from '../config';
import { getDb } from '../database';
import { findBusinessById, savePaymentToLocalDB, updateLocalBusinessRecords } from './reconciliation.core';
import { MappedPaymentData, ReconciliationBody, Business } from '../types';

// --- Bubble API Specific Functions ---

/**
 * Fetches a single payment object from the Bubble Data API.
 * @param paymentId - The unique ID of the payment in Bubble.
 * @returns The raw payment data object from Bubble's response.
 */
export const fetchFromBubble = async (paymentId: string): Promise<any> => {
  if (!config.bubble.apiKey || !config.bubble.appUrl) {
    throw new Error('Bubble API configuration is missing on the server.');
  }
  const bubbleApiUrl = `${config.bubble.appUrl}/payments/${paymentId}`;
  const bubbleResponse = await fetch(bubbleApiUrl, {
    headers: { 'Authorization': `Bearer ${config.bubble.apiKey}` }
  });

  if (!bubbleResponse.ok) {
    console.error('Failed to fetch from Bubble:', await bubbleResponse.text());
    return null;
  }
  const data = await bubbleResponse.json();
  return data.response;
};

/**
 * Patches an object in Bubble with the given payload.
 * @param type - The object type in Bubble (e.g., 'payments').
 * @param id - The unique ID of the object to patch.
 * @param payload - The data to update.
 */
export const patchToBubble = async (type: string, id: string, payload: object): Promise<void> => {
  if (!config.bubble.apiKey || !config.bubble.appUrl) {
    throw new Error('Bubble API configuration is missing on the server.');
  }
  const bubblePatchApiUrl = `${config.bubble.appUrl}/${type}/${id}`;
  const patchResponse = await fetch(bubblePatchApiUrl, {
    method: 'PATCH',
    headers: {
      'Authorization': `Bearer ${config.bubble.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  if (!patchResponse.ok) {
    const errorText = await patchResponse.text();
    console.error(`Failed to PATCH Bubble object ${type}/${id}:`, errorText);
    throw new Error(`Bubble API Patch failed: ${errorText}`);
  }
  console.log(`Successfully patched Bubble object ${type}/${id}`);
};

// --- Main Reconciliation Logic for Bubble ---

/**
 * Orchestrates the entire reconciliation process for a payment originating from Bubble.
 * @param body - The request body containing paymentId, businessId, and pincode.
 * @returns A success message object.
 */
export const reconcileBubblePayment = async (body: ReconciliationBody): Promise<{ message: string }> => {
  const { paymentId, businessId, pincode } = body;

  // 1. Fetch data from the source (Bubble)
  const rawPaymentData = await fetchFromBubble(paymentId);
  if (!rawPaymentData) {
    throw new Error('Payment to reconcile not found in Bubble.');
  }

  // 2. Find the corresponding business in the local database
  const businessDoc = await findBusinessById(businessId);

  // 3. Map the raw source data to a standardized format
  const paymentData: MappedPaymentData = {
    payment_id: paymentId,
    payment_amount: rawPaymentData.payment_amount,
    payment_type: rawPaymentData.payment_type,
    payment_date: rawPaymentData['Date Received'],
    transaction_id: rawPaymentData.ChargeID,
    email: rawPaymentData.Email,
    billing_address: {
      street: rawPaymentData['billing address'],
      city: rawPaymentData['billing city'],
      state: rawPaymentData['billing state'],
      zipCode: rawPaymentData['billing zip'],
    }
  };

  // 4. Use core functions to update local MongoDB collections
  await savePaymentToLocalDB(paymentData, businessDoc, pincode, 'bubble');

  const emailToUpdate = paymentData.email && !businessDoc.contact?.email ? paymentData.email : null;
  await updateLocalBusinessRecords(businessId, emailToUpdate);

  // 5. Construct the payload and patch the data back to the source (Bubble)
  const bubbleUpdatePayload: any = { reconciled: true };

  // Move original Bubble values to 'customer_' fields for archival.
  // Note: Field names from Bubble API are case-sensitive.
  if (rawPaymentData.pincode) {
    bubbleUpdatePayload['customer_pin'] = rawPaymentData.pincode;
  }
  if (rawPaymentData.business_name) {
    bubbleUpdatePayload['customer_name'] = rawPaymentData.business_name;
  }
  if (rawPaymentData.Website) {
    bubbleUpdatePayload['customer_website'] = rawPaymentData.Website;
  }

  // Update original Bubble fields with the correct data from the matched businessDoc.
  if (pincode) {
    bubbleUpdatePayload.pincode = pincode;
  }
  if (businessDoc.name) {
    bubbleUpdatePayload.business_name = businessDoc.name;
  }
  if (businessDoc.website) {
    bubbleUpdatePayload.Website = businessDoc.website;
  }

  // Keep other existing updates
  if (!paymentData.email && !businessDoc.contact?.email) {
    bubbleUpdatePayload.Email = businessDoc.contact.email;
  }
  const matchedCampaign = businessDoc.campaign_list.find((c: any) => c.pin_code === pincode);
  if (matchedCampaign?.pin_code?.includes('-')) {
    bubbleUpdatePayload['campaign-unique-id'] = matchedCampaign.pin_code.split('-')[0];
  }
  if (businessDoc.public_id) {
    bubbleUpdatePayload['Public business id'] = businessDoc.public_id;
  }

  await patchToBubble('payments', paymentId, bubbleUpdatePayload);

  return { message: 'Payment from Bubble successfully reconciled.' };
};
