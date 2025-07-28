import { Request, Response } from 'express';
import { getMatchConfig, updateMatchConfig, patchMatchConfig } from '../services/config.service';

/**
 * Handles GET requests to retrieve the current matching configuration.
 */
export const handleGetConfig = async (req: Request, res: Response): Promise<void> => {
  try {
    const config = getMatchConfig();
    res.status(200).json(config);
  } catch (error: any) {
    res.status(500).json({ error: 'Failed to retrieve configuration.' });
  }
};

/**
 * Handles PUT requests to overwrite the entire matching configuration.
 */
export const handleUpdateConfig = async (req: Request, res: Response): Promise<void> => {
  try {
    const newConfig = req.body;
    // Add validation for the incoming configuration structure
    const hasFields = Array.isArray(newConfig.fields);
    const hasTemporalRules = typeof newConfig.temporalRules === 'object' && newConfig.temporalRules !== null;

    if (!newConfig || !hasFields || !hasTemporalRules) {
      res.status(400).json({
        error: 'Invalid configuration format provided. It must include "fields" and "temporalRules".'
      });
      return;
    }

    updateMatchConfig(newConfig);
    res.status(200).json({ message: 'Configuration updated successfully.' });
  } catch (error: any) {
    res.status(500).json({ error: 'Failed to update configuration.' });
  }
};

/**
 * Handles PATCH requests to update a specific part of the matching configuration.
 */
export const handlePatchConfig = async (req: Request, res: Response): Promise<void> => {
  try {
    const { ruleType, identifier, property, value } = req.body;
    if (!ruleType || !identifier || !property || value === undefined) {
      res.status(400).json({ error: 'Request body must include ruleType, identifier, property, and value.' });
      return;
    }
    patchMatchConfig(ruleType, identifier, property, value);
    res.status(200).json({ message: `Configuration for '${identifier}' updated successfully.` });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};
