import { RequestHandler } from 'express';
import { addCampaignToBusiness } from '../services/campaign.service';

export const handleAddCampaign: RequestHandler = async (req, res, next) => {
  try {
    const { id } = req.params as { id: string };
    const { campaign } = req.body as { campaign?: string };

    if (!campaign || typeof campaign !== 'string' || campaign.trim().length === 0) {
      res.status(400).json({ error: "'campaign' (e.g., 'AAA01') is required" });
      return;
    }

    const result = await addCampaignToBusiness(id, campaign.trim());

    if (!result.modified) {
      if (result.reason === 'missing_business') {
        res.status(404).json({ error: 'business not found' }); return;
      }
      if (result.reason === 'missing_public_id') {
        res.status(400).json({ error: 'business missing public_id' }); return;
      }
      if (result.reason === 'missing_campaign') {
        res.status(404).json({ error: 'campaign not found' }); return;
      }
      if (result.reason === 'already_exists') {
        res.status(200).json({ message: 'campaign already present', ...result }); return;
      }
    }

    res.status(201).json({ message: 'campaign added', ...result });
  } catch (err) {
    next(err);
  }
};
