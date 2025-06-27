import fetch from 'node-fetch';
import { ObjectId } from 'mongodb';
import config from '../config.ts'; // Note the .ts extension
import { getDb } from '../database.ts'; // Note the .ts extension
import { UnlinkedPayment, Business } from '../types/index.ts'; // Note the .ts extension

const { apiKey, appUrl } = config.bubble;

// Fetches a single payment object from the Bubble Data API.
export const fetchPaymentById = async (paymentId: string): Promise<UnlinkedPayment | null> => {
  if (!apiKey || !appUrl) {
    throw new Error('Bubble API configuration is missing on the server.');
  }
  const bubbleApiUrl = `${appUrl}/api/1.1/obj/payments/${paymentId}`;
  const bubbleResponse = await fetch(bubbleApiUrl, {
    headers: { 'Authorization': `Bearer ${apiKey}` }
  });
  if (!bubbleResponse.ok) {
    console.error('Failed to fetch from Bubble:', await bubbleResponse.text());
    return null;
  }
  const data = await bubbleResponse.json();
  return data.response as UnlinkedPayment;
};

// Reconciles a payment by fetching details, updating local DB, and patching Bubble.
export const reconcilePayment = async (body: { paymentId: string; businessId: string; pincode: string }) => {
  const { paymentId, businessId, pincode } = body;
  if (!ObjectId.isValid(businessId)) {
    throw new Error(`Invalid businessId format: ${businessId}`);
  }

  const paymentData = await fetchPaymentById(paymentId);
  if (!paymentData) {
    throw new Error('Payment to reconcile not found in Bubble.');
  }

  const db = getDb();
  const businessCollection = db.collection<Business>('business');
  const businessDoc = await businessCollection.findOne({ _id: new ObjectId(businessId) });
  if (!businessDoc) {
    throw new Error('Business to reconcile not found in database.');
  }

  // --- Create local reconciled payment document ---
  const campaign = businessDoc.campaign_list?.find(c => c.pin_code === pincode);
  const newPaymentDoc = { /* ... build your payment doc ... */ };
  await db.collection('payments').insertOne(newPaymentDoc);
  console.log(`Successfully saved reconciled payment for business ${businessId}`);

  // --- Update local business document ---
  const businessUpdateOps: any = { $set: { active: true, paid_listing: true } };
  if (paymentData.Email && !businessDoc.contact?.email) {
    businessUpdateOps.$set['contact.email'] = paymentData.Email;
  }
  await businessCollection.updateOne({ _id: new ObjectId(businessId) }, businessUpdateOps);

  // --- Update audit staging ---
  await db.collection('audit_staging').updateOne(
      { _id: new ObjectId(businessId) },
      { $set: { paid_listing: true, status: 'completed' } }
  );

  // --- Update Bubble object ---
  const bubbleUpdatePayload: any = { reconciled: true, pincode };
  if (!paymentData.Email && businessDoc.contact?.email) bubbleUpdatePayload.Email = businessDoc.contact.email;
  // ... add other fields to update in Bubble ...

  await patchBubbleObject('payments', paymentId, bubbleUpdatePayload);

  return { message: 'Payment successfully reconciled.' };
};


// Patches an object in Bubble with the given payload.
export const patchBubbleObject = async (type: string, id: string, payload: object) => {
    if (!apiKey || !appUrl) {
      throw new Error('Bubble API configuration is missing on the server.');
    }
    const bubblePatchApiUrl = `${appUrl}/api/1.1/obj/${type}/${id}`;
    const patchResponse = await fetch(bubblePatchApiUrl, {
        method: 'PATCH',
        headers: {
            'Authorization': `Bearer ${apiKey}`,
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
