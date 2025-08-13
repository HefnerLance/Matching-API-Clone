// ==============================
// routes/campaign.routes.ts
// ==============================
import { Router } from 'express';
import { handleAddCampaign } from '../controllers/campaign.controller';

const router = Router();

// POST /api/v1/business/:id/campaigns  { campaign: "AAA01" }
router.post('/business/:id/campaigns', handleAddCampaign);

export default router;
