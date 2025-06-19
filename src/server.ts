import express from 'express';
import cors from 'cors';
import os from 'os'; // Import the 'os' module
import config from './config';
import { connectToDatabase } from './database';
import matchingRoutes from './routes/matching.routes';

/**
 * Finds the first non-internal IPv4 address of the machine.
 * @returns {string | undefined} The local network IP or undefined.
 */
const getLocalNetworkIp = (): string | undefined => {
    const nets = os.networkInterfaces();
    for (const name of Object.keys(nets)) {
        for (const net of nets[name]!) {
            // Skip over non-IPv4 and internal (i.e. 127.0.0.1) addresses
            if (net.family === 'IPv4' && !net.internal) {
                return net.address;
            }
        }
    }
    return undefined;
};


const startServer = async () => {
  // Connect to the database before starting the server
  await connectToDatabase();

  const app = express();

  // --- Middlewares ---
  // Enable Cross-Origin Resource Sharing for all routes
  app.use(cors());
  // Parse incoming JSON requests
  app.use(express.json());
  // Parse URL-encoded bodies
  app.use(express.urlencoded({ extended: true }));

  // --- API Routes ---
  app.use('/api/v1', matchingRoutes);

  // --- Health Check Route ---
  app.get('/health', (req, res) => {
    res.status(200).json({ status: 'UP' });
  });

  // --- Start Listening ---
  app.listen(config.port, () => {
    const port = config.port;
    const localIp = getLocalNetworkIp();
    console.log('\n🚀 Server is up and running!');
    console.log(`   - Local:   http://localhost:${port}`);
    if(localIp) {
      console.log(`   - Network: http://${localIp}:${port}`);
    }
    console.log('------------------------------------');
  });
};

startServer();
