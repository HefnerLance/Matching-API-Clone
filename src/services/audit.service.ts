const { ObjectId } = require('mongodb');
const { getDb } = require('../database');

// Flags a business for audit, creating or updating its record in the audit_staging collection.
const flagBusinessForAudit = async (body: { businessId: string; flag: string; actorId: string }) => {
  const { businessId, flag, actorId } = body;
  if (!ObjectId.isValid(businessId)) {
    throw new Error(`Invalid businessId format: ${businessId}`);
  }

  const db = getDb();
  const businessCollection = db.collection('business');
  const auditCollection = db.collection('audit_staging');

  const existingAuditDoc = await auditCollection.findOne({ _id: new ObjectId(businessId) });

  if (existingAuditDoc) {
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
    const businessDoc = await businessCollection.findOne({ _id: new ObjectId(businessId) });
    if (!businessDoc) {
      return { status: 404, data: { error: 'Business not found.' } };
    }
    const now = new Date();
    const newAuditDoc: any = {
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
    await auditCollection.insertOne(newAuditDoc);
    return { status: 201, data: { message: 'Business successfully flagged for audit.', auditId: newAuditDoc._id } };
  }
};

module.exports = {
    flagBusinessForAudit
}
