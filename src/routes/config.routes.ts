const { Router } = require('express');
const { handleGetConfig, handleUpdateConfig, handlePatchConfig } = require('../controllers/config.controller');

const router = Router();

/**
 * GET /api/v1/config/match
 * Retrieves the current matching configuration from match_config.json.
 */
router.get('/match', handleGetConfig);

/**
 * PUT /api/v1/config/match
 * Overwrites the match_config.json file with the provided JSON body.
 */
router.put('/match', handleUpdateConfig);

/**
 * PATCH /api/v1/config/match
 * Updates a single property of a rule within the match_config.json file.
 */
router.patch('/match', handlePatchConfig);

module.exports = router;
