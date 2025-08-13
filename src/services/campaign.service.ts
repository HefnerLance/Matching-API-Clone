import { ObjectId, UpdateFilter } from 'mongodb';
import { getDb } from '../database';
import { Business } from '../types';

type CampaignDoc = { campaign: string; brand?: string | null; mailed_on?: Date | string | null };

export async function addCampaignToBusiness(businessId: string, campaignCode: string) {
  const db = getDb();

  if (!ObjectId.isValid(businessId)) {
    throw new Error(`Invalid businessId: ${businessId}`);
  }

  const col = db.collection<Business>('business'); // <-- generic collection

  const business = await col.findOne(
    { _id: new ObjectId(businessId) },
    { projection: { public_id: 1 } }
  );

  if (!business) return { pin_code: '', modified: false, reason: 'missing_business' } as const;
  if (!business.public_id) return { pin_code: '', modified: false, reason: 'missing_public_id' } as const;

  const campaign = await db
    .collection<CampaignDoc>('campaigns')
    .findOne({ campaign: campaignCode }, { projection: { brand: 1, mailed_on: 1 } });

  if (!campaign) return { pin_code: '', modified: false, reason: 'missing_campaign' } as const;

  const pin_code = `${campaignCode}-${business.public_id}`;

  const entry: Business['campaign_list'][number] = {
    pin_code,
    brand: campaign.brand ?? null,
    mailed_on: campaign.mailed_on ? new Date(campaign.mailed_on as any) : null,
  };

  const update: UpdateFilter<Business> = {
    $push: { campaign_list: entry },
  };

  const res = await col.updateOne(
    { _id: new ObjectId(businessId), 'campaign_list.pin_code': { $ne: pin_code } },
    update
  );

  if (res.modifiedCount === 0) {
    return { pin_code, modified: false, reason: 'already_exists' } as const;
  }
  return { pin_code, modified: true, reason: 'created' } as const;
}
