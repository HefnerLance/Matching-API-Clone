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

  // --- Middlewares ---
  app.use(cors());
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  // --- Request Logger Middleware ---
  app.use((req, res, next) => {
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.originalUrl}`);
    next();
  });

  // --- API Routes ---
  // FIX: Moved router imports inside the startServer function to prevent potential
  // circular dependency issues during the initial module loading phase.
  const matchingRoutes = require('./routes/matching.routes');
  const configRoutes = require('./routes/config.routes');

  app.use('/api/v1', matchingRoutes);
  app.use('/api/v1/config', configRoutes);

  // --- Health Check Route ---
  app.get('/health', (req, res) => {
    res.status(200).json({ status: 'UP' });
  });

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
