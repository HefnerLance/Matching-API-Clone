import fetch from 'node-fetch';
import * as config from '../config';
import { findBusinessById, savePaymentToLocalDB, updateLocalBusinessRecords } from './reconciliation.core';
import { MappedPaymentData, ReconciliationBody } from '../types';

// --- DomainNetworks API Specific Functions ---

/**
 * Fetches a single payment object from the DomainNetworks API.
 * @param paymentId - The unique ID of the payment in DomainNetworks.
 * @returns The raw payment data object from the API's response.
 */
export const fetchFromDomainNetworks = async (paymentId: string): Promise<any> => {
  if (!config.domainNetworks.apiKey || !config.domainNetworks.appUrl) {
    throw new Error('DomainNetworks API configuration is missing on the server.');
  }
  const apiUrl = `${config.domainNetworks.appUrl}/payments/${paymentId}`;
  const response = await fetch(apiUrl, {
    headers: { 'Authorization': `Bearer ${config.domainNetworks.apiKey}` }
  });

  if (!response.ok) {
    console.error('Failed to fetch from DomainNetworks:', await response.text());
    return null;
  }
  return response.json();
};

/**
 * Patches an object in DomainNetworks with the given payload.
 * @param type - The object type (e.g., 'payments').
 * @param id - The unique ID of the object to patch.
 * @param payload - The data to update.
 */
const patchToDomainNetworks = async (type: string, id: string, payload: object): Promise<void> => {
  if (!config.domainNetworks.apiKey || !config.domainNetworks.appUrl) {
    throw new Error('DomainNetworks API configuration is missing on the server.');
  }
  const apiUrl = `${config.domainNetworks.appUrl}/${type}/${id}`;
  const patchResponse = await fetch(apiUrl, {
    method: 'PATCH',
    headers: {
      'Authorization': `Bearer ${config.domainNetworks.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  if (!patchResponse.ok) {
    const errorText = await patchResponse.text();
    console.error(`Failed to PATCH DomainNetworks object ${type}/${id}:`, errorText);
    throw new Error(`DomainNetworks API Patch failed: ${errorText}`);
  }
  console.log(`Successfully patched DomainNetworks object ${type}/${id}`);
};

// --- Main Reconciliation Logic for DomainNetworks ---

/**
 * Orchestrates the entire reconciliation process for a payment originating from DomainNetworks.
 * @param body - The request body containing paymentId, businessId, and pincode.
 * @returns A success message object.
 */
export const reconcileDomainNetworksPayment = async (body: ReconciliationBody): Promise<{ message: string }> => {
  const { paymentId, businessId, pincode } = body;

  // 1. Fetch data from the source
  const rawPaymentData = await fetchFromDomainNetworks(paymentId);
  if (!rawPaymentData) {
    throw new Error('Payment to reconcile not found in DomainNetworks.');
  }

  // 2. Find the corresponding business in the local database
  const businessDoc = await findBusinessById(businessId);

  // 3. Normalize the raw API data
  const unwrappedData = rawPaymentData.response ? rawPaymentData.response : rawPaymentData;
  const normalizedData: { [key: string]: any } = {};
  for (const key in unwrappedData) {
    if (Object.prototype.hasOwnProperty.call(unwrappedData, key)) {
      normalizedData[key.toLowerCase().replace(/ /g, '_')] = unwrappedData[key];
    }
  }

  // 4. Map the normalized data to a standardized format
  const paymentData: MappedPaymentData = {
    payment_id: paymentId,
    payment_amount: normalizedData.payment_amount,
    payment_type: normalizedData.payment_type,
    payment_date: normalizedData.date_received,
    transaction_id: normalizedData.chargeid,
    email: normalizedData.email,
    billing_address: {
      street: normalizedData.billing_address,
      city: normalizedData.billing_city,
      state: normalizedData.billing_state,
      zipCode: normalizedData.billing_zip,
    }
  };

  // 5. Use core functions to update local MongoDB collections
  await savePaymentToLocalDB(paymentData, businessDoc, pincode, 'domainNetworks');

  const emailToUpdate = paymentData.email && !businessDoc.contact?.email ? paymentData.email : null;
  await updateLocalBusinessRecords(businessId, emailToUpdate);

  // 6. Construct the payload and patch the data back to the source
  const updatePayload: any = { reconciled: true };

  await patchToDomainNetworks('payments', paymentId, updatePayload);

  return { message: 'Payment from DomainNetworks successfully reconciled.' };
};
