import { Request, Response, NextFunction } from 'express';
import * as config from '../config';

/**
 * Express middleware to protect routes by requiring a valid API key.
 * The key must be passed in the 'X-API-Key' header.
 */
export const requireApiKey = (req: Request, res: Response, next: NextFunction): void => {
  const apiKey = req.header('X-API-Key');

  if (!apiKey) {
    res.status(401).json({ error: 'Unauthorized: API Key is missing.' });
    return;
  }

  if (apiKey !== config.server.apiKey) {
    res.status(403).json({ error: 'Forbidden: Invalid API Key.' });
    return;
  }

  // If the key is valid, proceed to the next handler
  next();
};
