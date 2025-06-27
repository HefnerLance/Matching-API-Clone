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

  app.use(cors());
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  app.use((req: any, res: any, next: any) => {
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.originalUrl}`);
    next();
  });

  const matchingRoutes = require('./routes/matching.routes');
  const configRoutes = require('./routes/config.routes');

  app.use('/api/v1', matchingRoutes);
  app.use('/api/v1/config', configRoutes);

  app.get('/health', (req: any, res: any) => {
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
