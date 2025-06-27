const { MongoClient, Db } = require('mongodb');
const config = require('./config');

let db: any;

/**
 * Connects to the MongoDB database.
 * This function should be called once when the server starts.
 */
const connectToDatabase = async (): Promise<void> => {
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
const getDb = (): any => {
  if (!db) {
    throw new Error('Database not initialized. Call connectToDatabase first.');
  }
  return db;
};

module.exports = {
    connectToDatabase,
    getDb
}
