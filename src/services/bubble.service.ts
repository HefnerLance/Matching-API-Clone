const fetch = require('node-fetch');
const { ObjectId } = require('mongodb');
const config = require('../config');
const { getDb } = require('../database');

const { apiKey, appUrl } = config.bubble;

// Fetches a single payment object from the Bubble Data API.
const fetchPaymentById = async (paymentId: string) => {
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
  return data.response;
};

// Reconciles a payment by fetching details, updating local DB, and patching Bubble.
const reconcilePayment = async (body: { paymentId: string; businessId: string; pincode: string }) => {
  const { paymentId, businessId, pincode } = body;
  if (!ObjectId.isValid(businessId)) {
    throw new Error(`Invalid businessId format: ${businessId}`);
  }

  const paymentData = await fetchPaymentById(paymentId);
  if (!paymentData) {
    throw new Error('Payment to reconcile not found in Bubble.');
  }

  const db = getDb();
  const businessCollection = db.collection('business');
  const businessDoc = await businessCollection.findOne({ _id: new ObjectId(businessId) });
  if (!businessDoc) {
    throw new Error('Business to reconcile not found in database.');
  }

  const newPaymentDoc = {
    payment_id: paymentId,
    business_id: businessDoc.business_id,
    campaign_id: pincode,
    mailer_code: pincode,
    payment_amount: paymentData.payment_amount,
    payment_method: paymentData.payment_type || 'onlinecc',
    payment_date: paymentData['Date Received'] ? new Date(paymentData['Date Received']) : new Date(),
    transaction_id: paymentData.ChargeID,
    status: 'completed',
    billing_details: {
      email: paymentData.Email || businessDoc.contact?.email,
      company_name: businessDoc.name,
      billing_address: {
        street: paymentData['billing address'] || businessDoc.address?.street,
        city: paymentData['billing city'] || businessDoc.address?.city,
        state: paymentData['billing state'] || businessDoc.address?.state_name,
        zipCode: paymentData['billing zip'] || businessDoc.address?.zipCode,
        country: 'US'
      }
    },
    public_id: businessDoc.public_id
  };

  await db.collection('payments').updateOne(
    { payment_id: paymentId },
    {
      $set: newPaymentDoc,
      $setOnInsert: { created_at: new Date() },
      $currentDate: { updated_at: true }
    },
    { upsert: true }
  );

  console.log(`Successfully saved or updated reconciled payment for business ${businessId}`);

  const businessUpdateOps: any = { $set: { active: true, paid_listing: true } };
  if (paymentData.Email && !businessDoc.contact?.email) {
    businessUpdateOps.$set['contact.email'] = paymentData.Email;
  }
  await businessCollection.updateOne({ _id: new ObjectId(businessId) }, businessUpdateOps);

  await db.collection('audit_staging').updateOne(
      { _id: new ObjectId(businessId) },
      { $set: { paid_listing: true, status: 'completed' } }
  );

  const bubbleUpdatePayload: any = { reconciled: true };
  if (!paymentData.Email && businessDoc.contact?.email) bubbleUpdatePayload.Email = businessDoc.contact.email;
  if (businessDoc.website) bubbleUpdatePayload['mongo_website'] = businessDoc.website;

  // --- Corrected Block ---
  const matchedCampaign = businessDoc.campaign_list.find((c: any) => c.pin_code === pincode);

  if (matchedCampaign && matchedCampaign.pin_code && matchedCampaign.pin_code.includes('-')) {
    const parts = matchedCampaign.pin_code.split('-');
    bubbleUpdatePayload['campaign-unique-id'] = parts[0];
  }

  if (businessDoc.public_id) {
    bubbleUpdatePayload['Public business id'] = businessDoc.public_id;
  }
  // --- End Corrected Block ---

  await patchBubbleObject('payments', paymentId, bubbleUpdatePayload);

  return { message: 'Payment successfully reconciled.' };
};


// Patches an object in Bubble with the given payload.
const patchBubbleObject = async (type: string, id: string, payload: object) => {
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

module.exports = {
    fetchPaymentById,
    reconcilePayment,
    patchBubbleObject
}
