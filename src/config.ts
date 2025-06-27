const dotenv = require('dotenv');

dotenv.config();

// DEBUG: Log environment variables to check if .env is loaded
console.log('--- Checking Environment Variables ---');
console.log('PORT from .env:', process.env.PORT); // Added PORT log for better debugging
console.log('DB_NAME from .env:', process.env.DB_NAME);
console.log('MONGO_URI from .env is set:', !!process.env.MONGO_URI); // Log if the URI is set, but not the URI itself for security
console.log('------------------------------------');


const config = {
  port: process.env.PORT || 3000,
  mongo: {
    uri: process.env.MONGO_URI || 'mongodb://localhost:27017',
    dbName: process.env.DB_NAME || 'default_db',
  },
  bubble: {
      apiKey: process.env.BUBBLE_API_KEY,
      appUrl: process.env.BUBBLE_APP_URL,
  }
};

module.exports = config;
