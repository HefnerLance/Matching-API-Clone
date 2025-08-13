import { ObjectId } from 'mongodb';
import { getDb } from '../database';
import { Business, MappedPaymentData } from '../types';

/**
 * Finds a business document by its MongoDB ObjectId.
 */
export const findBusinessById = async (
  businessId: string
): Promise<Business> => {
  if (!ObjectId.isValid(businessId)) {
    throw new Error(`Invalid businessId format: ${businessId}`);
  }
  const db = getDb();
  const businessDoc = await db
    .collection<Business>('business')
    .findOne({ _id: new ObjectId(businessId) });
  if (!businessDoc) {
    throw new Error('Business to reconcile not found in database.');
  }
  return businessDoc;
};

/**
 * Creates or updates the payment document in the local 'payments' collection.
 */
export const savePaymentToLocalDB = async (
  paymentData: MappedPaymentData,
  businessDoc: Business,
  pincode: string,
  source: string
): Promise<void> => {
  const db = getDb();

  // Find the specific campaign from the business's list that matches the reconciled pincode.
  const matchedCampaign = businessDoc.campaign_list.find(
    (c) => c.pin_code === pincode
  );

  const newPaymentDoc: any = {
    payment_id: paymentData.payment_id,
    business_id: businessDoc.public_id,
    campaign_id: pincode ? pincode.split('-')[0] : pincode,
    mailer_code: pincode,
    brand: matchedCampaign ? matchedCampaign.brand : null, // Add the brand from the matched campaign
    payment_amount: paymentData.payment_amount,
    payment_method: paymentData.payment_type || 'onlinecc',
    payment_date: paymentData.payment_date
      ? new Date(paymentData.payment_date)
      : new Date(),
    transaction_id: paymentData.transaction_id,
    status: 'completed',
    source: source,
    billing_details: {
      email: paymentData.email || businessDoc.contact?.email,
      company_name: businessDoc.name,
      billing_address: {
        street:
          paymentData.billing_address?.street || businessDoc.address?.street,
        city: paymentData.billing_address?.city || businessDoc.address?.city,
        state:
          paymentData.billing_address?.state || businessDoc.address?.state_name,
        zipCode:
          paymentData.billing_address?.zipCode || businessDoc.address?.zipCode,
        country: 'US',
      },
    },
    public_id: businessDoc.public_id,
  };

  if (source === 'domainNetworks' && (paymentData as any).pincode) {
    newPaymentDoc.original_pincode = (paymentData as any).pincode;
  }

  await db
    .collection('payments')
    .updateOne(
      { payment_id: newPaymentDoc.payment_id },
      {
        $set: newPaymentDoc,
        $setOnInsert: { created_at: new Date() },
        $currentDate: { updated_at: true },
      },
      { upsert: true }
    );
  console.log(
    `Successfully saved payment ${newPaymentDoc.payment_id} to local DB.`
  );
};

/**
 * Updates the local 'business' and 'audit_staging' collections.
 */
export const updateLocalBusinessRecords = async (
  businessId: string,
  email: string | null
): Promise<void> => {
  const db = getDb();
  const businessUpdateOps: any = { $set: { active: true, paid_listing: true } };
  if (email) {
    businessUpdateOps.$set['contact.email'] = email;
  }
  await db
    .collection('business')
    .updateOne({ _id: new ObjectId(businessId) }, businessUpdateOps);

  await db.collection('audit_staging').updateOne(
    { _id: new ObjectId(businessId) },
    {
      $set: {
        paid_listing: true,
        reconciliation_state: 'reconciled',
        reconciliation_note:
          'The related business document has passed through payment reconciliation',
      },
    }
  );
  console.log(`Updated local business and audit records for ${businessId}`);
};
