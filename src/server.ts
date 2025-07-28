import express, { Express, Request, Response, NextFunction } from 'express';
import cors from 'cors';
import os from 'os';
import * as config from './config';
import { connectToDatabase } from './database';

// Import your route modules
import matchingRoutes from './routes/matching.routes';
import configRoutes from './routes/config.routes';
import batchRoutes from './routes/batch.routes';

// Import the new authentication middleware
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
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  app.use((req: Request, res: Response, next: NextFunction) => {
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.originalUrl}`);
    next();
  });

  // --- API Routes ---
  // Create a new router for all v1 API routes
  const apiV1Router = express.Router();

  // Protect all routes under this router with the API key middleware
  apiV1Router.use(requireApiKey);

  // Mount your existing routes onto the protected router
  apiV1Router.use('/', matchingRoutes);
  apiV1Router.use('/config', configRoutes);
  apiV1Router.use('/batch', batchRoutes);

  // Mount the protected router to the main app
  app.use('/api/v1', apiV1Router);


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
