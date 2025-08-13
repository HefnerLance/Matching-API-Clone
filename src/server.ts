import express, { Express, Request, Response, NextFunction } from 'express';
import cors from 'cors';
import os from 'os';
import * as config from './config';
import { connectToDatabase } from './database';

// Import your route modules
import matchingRoutes from './routes/matching.routes';
import configRoutes from './routes/config.routes';
import batchRoutes from './routes/batch.routes';
import campaignRoutes from './routes/campaign.routes';

// Import the authentication middleware
import { requireApiKey } from './middleware/auth';

/**
 * Finds the first non-internal IPv4 address of the machine.
 * @returns The local network IP or undefined.
 */
const getLocalNetworkIp = (): string | undefined => {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    const networkInterface = nets[name];
    if (networkInterface) {
      for (const net of networkInterface) {
        if (net.family === 'IPv4' && !net.internal) {
          return net.address;
        }
      }
    }
  }
  return undefined;
};

/**
 * Initializes the database connection and starts the Express server.
 */
const startServer = async (): Promise<void> => {
  await connectToDatabase();

  const app: Express = express();

  // --- Middleware Setup ---
  app.use(cors());

  // This middleware intercepts the raw request body to sanitize and fix it
  // before the standard JSON parser attempts to read it.
  app.use((req, res, next) => {
    // Only apply this logic to the batch reconcile endpoint
    if (req.originalUrl !== '/api/v1/batch/reconcile' || req.method !== 'POST') {
      return express.json()(req, res, next);
    }

    const chunks: any[] = [];
    req.on('data', chunk => {
      chunks.push(chunk);
    });

    req.on('end', () => {
      try {
        let rawBody = Buffer.concat(chunks).toString('utf8');
        (req as any).rawBodyForLogging = rawBody; // Save original for logging

        // 1. Sanitize non-breaking spaces
        let sanitizedBody = rawBody.replace(/\u00A0/g, ' ');

        // 2. Fix malformed array by wrapping with brackets if needed
        const trimmedBody = sanitizedBody.trim();
        if (!trimmedBody.startsWith('[') && !trimmedBody.endsWith(']')) {
          sanitizedBody = `[${trimmedBody}]`;
        }

        // 3. Parse the fixed body and attach it to the request
        req.body = JSON.parse(sanitizedBody);
        next();
      } catch (error) {
        console.error('Failed to parse sanitized JSON body:', error);
        res.status(400).json({ error: 'Malformed JSON in request body.' });
      }
    });
  });

  app.use(express.urlencoded({ extended: true }));

  // This middleware will now log the raw (but sanitized) body if it exists
  app.use((req: Request, res: Response, next: NextFunction) => {
    let logMessage = `[${new Date().toISOString()}] ${req.method} ${req.originalUrl}`;

    if ((req as any).rawBodyForLogging) {
      logMessage += `\n--- RAW REQUEST BODY ---\n${(req as any).rawBodyForLogging}\n-----------------------------`;
    }
    console.log(logMessage);
    next();
  });

  // --- API Routes ---
  const apiV1Router = express.Router();
  apiV1Router.use(requireApiKey);
  apiV1Router.use('/', matchingRoutes);
  apiV1Router.use('/config', configRoutes);
  apiV1Router.use('/batch', batchRoutes);
  app.use('/api/v1', apiV1Router);
app.use('/api/v1', campaignRoutes);
  // Health check endpoint (unprotected)
  app.get('/health', (req: Request, res: Response) => {
    res.status(200).json({ status: 'UP' });
  });

  // --- Start Server ---
  app.listen(config.port, () => {
    const port = config.port;
    const localIp = getLocalNetworkIp();
    console.log('\n🚀 Server is up and running!');
    console.log(`   - Local:   http://localhost:${port}`);
    if (localIp) {
      console.log(`   - Network: http://${localIp}:${port}`);
    }
    console.log('------------------------------------');
  });
};

startServer();
