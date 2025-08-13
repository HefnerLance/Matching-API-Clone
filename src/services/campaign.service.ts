
import { ObjectId, UpdateFilter } from 'mongodb';
import { getDb } from '../database';
import { Business } from '../types';

export type AddCampaignResult = {
  pin_code: string;
  modified: boolean;
  reason?: 'already_exists' | 'created' | 'missing_business' | 'missing_campaign' | 'missing_public_id';
};

type CampaignDoc = { campaign: string; brand?: string | null; mailed_on?: Date | string | null };

export async function addCampaignToBusiness(
  businessId: string,
  campaignCode: string
): Promise<AddCampaignResult> {
  const db = getDb();

  if (!ObjectId.isValid(businessId)) {
    throw new Error(`Invalid businessId: ${businessId}`);
  }

  const col = db.collection<Business>('business');

  // Need public_id to compose the pin_code
  const business = await col.findOne(
    { _id: new ObjectId(businessId) },
    { projection: { public_id: 1 } }
  );

  if (!business) return { pin_code: '', modified: false, reason: 'missing_business' };
  if (!business.public_id) return { pin_code: '', modified: false, reason: 'missing_public_id' };

  // Get campaign metadata
  const campaign = await db
    .collection<CampaignDoc>('campaigns')
    .findOne({ campaign: campaignCode }, { projection: { brand: 1, mailed_on: 1 } });

  if (!campaign) return { pin_code: '', modified: false, reason: 'missing_campaign' };

  const pin_code = `${campaignCode}-${business.public_id}`;

  type CampaignListItem = NonNullable<Business['campaign_list']>[number];
  const entry: CampaignListItem = {
    pin_code,
    brand: campaign.brand ?? '',
    mailed_on: campaign.mailed_on ? new Date(campaign.mailed_on as any) : undefined,
  };

  const update: UpdateFilter<Business> = {
    $push: {
      campaign_list: {
        $each: [entry],
      } as any,
    },
  };

  const updateRes = await col.updateOne(
    { _id: new ObjectId(businessId), 'campaign_list.pin_code': { $ne: pin_code } },
    update
  );

  if (updateRes.modifiedCount === 0) {
    return { pin_code, modified: false, reason: 'already_exists' };
  }

  return { pin_code, modified: true, reason: 'created' };
}
