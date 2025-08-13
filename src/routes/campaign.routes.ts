import { Router } from 'express';
import { handleAddCampaign } from '../controllers/campaign.controller';

const router = Router();
router.post('/business/:id/campaigns', handleAddCampaign);
export default router;
