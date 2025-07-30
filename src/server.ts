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

  // ✅ START: ADD THIS CODE FOR DEBUGGING
  // This 'verify' function will run before JSON parsing
  const rawBodySaver = (req: Request, res: Response, buf: Buffer, encoding: BufferEncoding) => {
    if (buf && buf.length) {
      // Add a new property to the request object
      (req as any).rawBody = buf.toString(encoding || 'utf8');
    }
  };
  // ✅ END: ADD THIS CODE FOR DEBUGGING

  // Pass the verify function to express.json
  app.use(express.json({ verify: rawBodySaver }));
  app.use(express.urlencoded({ extended: true }));

  app.use((req: Request, res: Response, next: NextFunction) => {
    // ✅ START: MODIFY YOUR LOGGER
    let logMessage = `[${new Date().toISOString()}] ${req.method} ${req.originalUrl}`;
    // If the raw body was saved, print it.
    if ((req as any).rawBody) {
      logMessage += `\n--- RAW REQUEST BODY ---\n${(req as any).rawBody}\n------------------------`;
    }
    console.log(logMessage);
    // ✅ END: MODIFY YOUR LOGGER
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
