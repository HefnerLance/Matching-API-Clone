import { ObjectId } from 'mongodb';
import { getDb } from '../database.ts'; // Note the .ts extension
import { Business, AuditDocument } from '../types/index.ts'; // Note the .ts extension

// Flags a business for audit, creating or updating its record in the audit_staging collection.
export const flagBusinessForAudit = async (body: { businessId: string; flag: string; actorId: string }) => {
  const { businessId, flag, actorId } = body;
  if (!ObjectId.isValid(businessId)) {
    throw new Error(`Invalid businessId format: ${businessId}`);
  }

  const db = getDb();
  const businessCollection = db.collection<Business>('business');
  const auditCollection = db.collection<AuditDocument>('audit_staging');

  const existingAuditDoc = await auditCollection.findOne({ _id: new ObjectId(businessId) });

  if (existingAuditDoc) {
    // If it exists, update it
    const now = new Date();
    await auditCollection.updateOne(
      { _id: new ObjectId(businessId) },
      {
        $addToSet: { flags: flag },
        $push: { actor_history: { actor_id: actorId, at: now } },
        $set: { last_audited_at: now, status: 'pending_review', paid_listing: true }
      }
    );
    const updatedDoc = await auditCollection.findOne({ _id: new ObjectId(businessId) });
    return { status: 200, data: { message: "Audit record updated.", auditId: existingAuditDoc._id, flags: updatedDoc?.flags }};
  } else {
    // If it doesn't exist, create a new one
    const businessDoc = await businessCollection.findOne({ _id: new ObjectId(businessId) });
    if (!businessDoc) {
      return { status: 404, data: { error: 'Business not found.' } };
    }
    const now = new Date();
    const newAuditDoc: AuditDocument = {
      ...businessDoc,
      flagged_at: now,
      flags: [flag],
      source: "flag-engine",
      last_audited_at: now,
      actor_history: [{ actor_id: actorId, at: now }],
      actor_id: actorId,
      status: "pending_review",
      paid_listing: true,
    };
    await auditCollection.insertOne(newAuditDoc as any);
    return { status: 201, data: { message: 'Business successfully flagged for audit.', auditId: newAuditDoc._id } };
  }
};
