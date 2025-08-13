// ==============================
// controllers/campaign.controller.ts
// ==============================
import { Request, Response } from 'express';
import { addCampaignToBusiness } from '../services/campaign.service';

export async function handleAddCampaign(req: Request, res: Response) {
  try {
    const { id } = req.params;
    const { campaign } = req.body as { campaign?: string };

    if (!campaign || typeof campaign !== 'string' || campaign.trim().length === 0) {
      return res.status(400).json({ error: "'campaign' (e.g., 'AAA01') is required" });
    }

    const result = await addCampaignToBusiness(id, campaign.trim());

    if (!result.modified) {
      if (result.reason === 'missing_business') return res.status(404).json({ error: 'business not found' });
      if (result.reason === 'missing_public_id') return res.status(400).json({ error: 'business missing public_id' });
      if (result.reason === 'missing_campaign') return res.status(404).json({ error: 'campaign not found' });
      if (result.reason === 'already_exists') return res.status(200).json({ message: 'campaign already present', ...result });
    }

    return res.status(201).json({ message: 'campaign added', ...result });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'internal error' });
  }
}
