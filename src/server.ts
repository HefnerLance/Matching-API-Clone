const express = require('express');
const cors = require('cors');
const os = require('os');
const config = require('./config');
const { connectToDatabase } = require('./database');

/**
 * Finds the first non-internal IPv4 address of the machine.
 * @returns {string | undefined} The local network IP or undefined.
 */
const getLocalNetworkIp = () => {
    const nets = os.networkInterfaces();
    for (const name of Object.keys(nets)) {
        for (const net of nets[name]) {
            // Skip over non-IPv4 and internal (i.e. 127.0.0.1) addresses
            if (net.family === 'IPv4' && !net.internal) {
                return net.address;
            }
        }
    }
    return undefined;
};

const startServer = async () => {
  await connectToDatabase();
  const app = express();

  app.use(cors());
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  // Middleware to log requests
  app.use((req: any, res: any, next: any) => {
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.originalUrl}`);
    next();
  });

  // Import routes
  const matchingRoutes = require('./routes/matching.routes');
  const configRoutes = require('./routes/config.routes');
  const batchRoutes = require('./routes/batch.routes'); // Import the new batch routes

  // Use routes
  app.use('/api/v1', matchingRoutes);
  app.use('/api/v1/config', configRoutes);
  app.use('/api/v1/batch', batchRoutes); // Use the new batch routes

  // Health check endpoint
  app.get('/health', (req: any, res: any) => {
    res.status(200).json({ status: 'UP' });
  });

  // Start the server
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
