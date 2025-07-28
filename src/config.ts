import dotenv from 'dotenv';

// Load environment variables from a .env file at the project root
dotenv.config();

// DEBUG: Log environment variables to check if .env is loaded correctly
console.log('--- Checking Environment Variables ---');
console.log('PORT from .env:', process.env.PORT);
console.log('DB_NAME from .env:', process.env.DB_NAME);
console.log('MONGO_URI from .env is set:', !!process.env.MONGO_URI);
console.log('------------------------------------');
export const server = {
  apiKey: process.env.API_KEY || ''
};

/**
 * Application port.
 */
export const port = process.env.PORT || 8080;

/**
 * MongoDB connection settings.
 */
export const mongo = {
  uri: process.env.MONGO_URI || 'mongodb://localhost:27017',
  dbName: process.env.DB_NAME || 'business_matching_db'
};

/**
 * Configuration for the Bubble API.
 */
export const bubble = {
  apiKey: process.env.BUBBLE_API_KEY || '',
  appUrl: process.env.BUBBLE_APP_URL || ''
};

/**
 * Configuration for the DomainNetworks API.
 */
export const domainNetworks = {
  apiKey: process.env.DN_KEY || '',
  appUrl: process.env.DN_APP_URL || 'https://domainnetworks.com/api/1.1/obj'
};
