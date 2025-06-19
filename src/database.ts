// =================================================================
// ==== 6. FILE: src/database.ts ===================================
// =================================================================
import { MongoClient, Db } from 'mongodb';
import config from './config';

let db: Db;

/**
 * Connects to the MongoDB database.
 * This function should be called once when the server starts.
 */
export const connectToDatabase = async (): Promise<void> => {
  try {
    const client = new MongoClient(config.mongo.uri);
    await client.connect();
    db = client.db(config.mongo.dbName);
    console.log(`Successfully connected to database: ${db.databaseName}`);
  } catch (error) {
    console.error('Error connecting to the database', error);
    process.exit(1);
  }
};
/**
 * Returns the database instance.
 * @returns {Db} The MongoDB database instance.
 */
export const getDb = (): Db => {
  if (!db) {
    throw new Error('Database not initialized. Call connectToDatabase first.');
  }
  return db;
};
