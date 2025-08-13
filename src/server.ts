import express, { Express, Request, Response, NextFunction } from 'express';
import cors from 'cors';
import os from 'os';
import * as config from './config';
import { connectToDatabase } from './database';

// Route modules
import matchingRoutes from './routes/matching.routes';
import configRoutes from './routes/config.routes';
import batchRoutes from './routes/batch.routes';
import campaignRoutes from './routes/campaign.routes';

// Auth middleware
import { requireApiKey } from './middleware/auth';

const JSON_LIMIT = '2mb';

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

  // --- Global Middleware ---
  app.use(cors());

  // Public health check (unprotected)
  app.get('/health', (_req: Request, res: Response) => {
    res.status(200).json({ status: 'UP' });
  });

  // Custom sanitizer ONLY for POST /api/v1/batch/reconcile.
  // Everything else uses express.json with a larger limit.
  app.use((req, res, next) => {
    const isBatchReconcile =
      req.method === 'POST' && req.originalUrl === '/api/v1/batch/reconcile';

    if (!isBatchReconcile) {
      // All non-batch routes → standard JSON parser with limit
      return express.json({ limit: JSON_LIMIT })(req, res, next);
    }

    // Raw body capture + sanitize for batch reconcile
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      try {
        let rawBody = Buffer.concat(chunks).toString('utf8');
        (req as any).rawBodyForLogging = rawBody; // keep original for logs

        // 1) Replace non-breaking spaces
        let sanitizedBody = rawBody.replace(/\u00A0/g, ' ');

        // 2) Wrap into array if it isn't one
        const trimmed = sanitizedBody.trim();
        if (!trimmed.startsWith('[') && !trimmed.endsWith(']')) {
          sanitizedBody = `[${trimmed}]`;
        }

        // 3) Parse
        req.body = JSON.parse(sanitizedBody);
        next();
      } catch (error) {
        console.error('Failed to parse sanitized JSON body:', error);
        res.status(400).json({ error: 'Malformed JSON in request body.' });
      }
    });
  });

  // urlencoded with limit (for form posts if any)
  app.use(express.urlencoded({ extended: true, limit: JSON_LIMIT }));

  // Request logging (also prints raw body when available)
  app.use((req: Request, _res: Response, next: NextFunction) => {
    let logMessage = `[${new Date().toISOString()}] ${req.method} ${req.originalUrl}`;
    if ((req as any).rawBodyForLogging) {
      logMessage += `\n--- RAW REQUEST BODY ---\n${(req as any).rawBodyForLogging}\n-----------------------------`;
    }
    console.log(logMessage);
    next();
  });

  // --- Protected API Routes (/api/v1) ---
  const apiV1Router = express.Router();
  apiV1Router.use(requireApiKey);

  apiV1Router.use('/', matchingRoutes);
  apiV1Router.use('/config', configRoutes);
  apiV1Router.use('/batch', batchRoutes);
  apiV1Router.use('/', campaignRoutes); // new campaign endpoint, protected

  app.use('/api/v1', apiV1Router);

  // --- Start Server (respect platform PORT) ---
  const port = Number(process.env.PORT ?? (config as any).port ?? 3000);
  app.listen(port, '0.0.0.0', () => {
    const localIp = getLocalNetworkIp();
    console.log('\n🚀 Server is up and running!');
    console.log(`   - Local:   http://localhost:${port}`);
    if (localIp) console.log(`   - Network: http://${localIp}:${port}`);
    console.log('------------------------------------');
  });
};

startServer();
