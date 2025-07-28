// reconciliation.core.ts
import { ObjectId } from 'mongodb';
import { getDb } from '../database';
import { Business, MappedPaymentData } from '../types'; // Adjusted path

/**
 * Finds a business document by its MongoDB ObjectId.
 */
export const findBusinessById = async (businessId: string): Promise<Business> => {
  if (!ObjectId.isValid(businessId)) {
    throw new Error(`Invalid businessId format: ${businessId}`);
  }
  const db = getDb();
  const Business = await db.collection<Business>('business').findOne({ _id: new ObjectId(businessId) });
  if (!Business) {
    throw new Error('Business to reconcile not found in database.');
  }
  return Business;
};

/**
 * Creates or updates the payment document in the local 'payments' collection.
 */
export const savePaymentToLocalDB = async (paymentData: MappedPaymentData, Business: Business, pincode: string, source: string): Promise<void> => {
  const db = getDb();
  const newPaymentDoc = {
    payment_id: paymentData.payment_id,
    business_id: Business.business_id,
    campaign_id: pincode,
    mailer_code: pincode,
    payment_amount: paymentData.payment_amount,
    payment_method: paymentData.payment_type || 'onlinecc',
    payment_date: paymentData.payment_date ? new Date(paymentData.payment_date) : new Date(),
    transaction_id: paymentData.transaction_id,
    status: 'completed',
    source: source,
    billing_details: { /* ... */ },
    public_id: Business.public_id
  };

  await db.collection('payments').updateOne(
    { payment_id: newPaymentDoc.payment_id },
    { $set: newPaymentDoc, $setOnInsert: { created_at: new Date() }, $currentDate: { updated_at: true } },
    { upsert: true }
  );
  console.log(`Successfully saved payment ${newPaymentDoc.payment_id} to local DB.`);
};

/**
 * Updates the local 'business' and 'audit_staging' collections.
 */
export const updateLocalBusinessRecords = async (businessId: string, email: string | null): Promise<void> => {
    const db = getDb();
    const businessUpdateOps: any = { $set: { active: true, paid_listing: true } };
    if (email) {
        businessUpdateOps.$set['contact.email'] = email;
    }
    await db.collection('business').updateOne({ _id: new ObjectId(businessId) }, businessUpdateOps);
    await db.collection('audit_staging').updateOne(
        { _id: new ObjectId(businessId) },
        { $set: { paid_listing: true, status: 'completed' } }
    );
    console.log(`Updated local business and audit records for ${businessId}`);
};
