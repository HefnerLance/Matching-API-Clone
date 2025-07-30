import express, { Express, Request, Response, NextFunction } from 'express';
import cors from 'cors';
import os from 'os';
import * as config from './config';
import { connectToDatabase } from './database';

// Import your route modules
import matchingRoutes from './routes/matching.routes';
import configRoutes from './routes/config.routes';
import batchRoutes from './routes/batch.routes';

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

  // This 'verify' function will run before JSON parsing.
  // We use it to sanitize the raw body, replacing non-breaking spaces with regular spaces.
  const rawBodySanitizer = (req: Request, res: Response, buf: Buffer, encoding: BufferEncoding) => {
    if (buf && buf.length) {
      const rawBody = buf.toString(encoding || 'utf8');
      // Replace non-breaking space characters (\u00A0) with regular spaces (\u0020)
      const sanitizedBody = rawBody.replace(/\u00A0/g, ' ');
      // Overwrite the buffer with the sanitized body
      (req as any).rawBody = sanitizedBody; // Save for logging
      // IMPORTANT: We must re-encode the sanitized string back into a buffer for body-parser
      (req as any).buffer = Buffer.from(sanitizedBody, 'utf8');
    }
  };

  // We need to override the json parser to use our sanitized buffer
  const customJsonParser = (req: Request, res: Response, next: NextFunction) => {
      // If our sanitizer ran and created a new buffer, use it. Otherwise, use the original body.
      if ((req as any).buffer) {
          (req as any).body = JSON.parse((req as any).buffer.toString('utf8'));
          next();
      } else {
          // Fallback to the default express.json() if our sanitizer didn't run
          express.json()(req, res, next);
      }
  };


  // Run the sanitizer first
  app.use((req, res, next) => {
      const chunks: any[] = [];
      req.on('data', chunk => {
          chunks.push(chunk);
      });
      req.on('end', () => {
          const buffer = Buffer.concat(chunks);
          rawBodySanitizer(req, res, buffer, 'utf8');
          next();
      });
  });

  // Then run our custom parser
  app.use(customJsonParser);

  app.use(express.urlencoded({ extended: true }));

  // This middleware will now log the raw (but sanitized) body if it exists
  app.use((req: Request, res: Response, next: NextFunction) => {
    let logMessage = `[${new Date().toISOString()}] ${req.method} ${req.originalUrl}`;

    if ((req as any).rawBody) {
      logMessage += `\n--- SANITIZED REQUEST BODY ---\n${(req as any).rawBody}\n-----------------------------`;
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
