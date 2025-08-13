import * as fs from 'fs';
import * as path from 'path';

// --- Type Definitions for Match Configuration ---

interface MatchFieldRule {
  paymentField: string;
  dbField: string;
  queryType: 'exact' | 'exact-in-array' | 'regex' | 'regex-normalized';
  weight: number;
  useCollation?: boolean;
}

interface StructuralPenalty {
  condition: string;
  dbField: string;
  check: 'isNullOrEmpty';
  weight: number;
}

interface MatchConfig {
  fields: MatchFieldRule[];
  temporalRules: any; // Define more strictly if the structure is known
  structuralPenalties: StructuralPenalty[];
}

// --- Module Variables ---

let matchConfig: MatchConfig;
const configPath = path.resolve(process.cwd(), 'match_config.json');

// --- Core Functions ---

/**
 * Loads the matching configuration from the match_config.json file.
 * If the file doesn't exist or is invalid, it uses a default fallback.
 */
const loadConfig = (): void => {
  try {
    const rawData = fs.readFileSync(configPath, 'utf-8');
    matchConfig = JSON.parse(rawData);
    console.log('Successfully loaded matching configuration.');
  } catch (error) {
    console.error('Failed to load match_config.json. Using default fallback.', error);
    // Provide a default structure to prevent runtime errors
    matchConfig = { fields: [], temporalRules: {}, structuralPenalties: [] };
  }
};

/**
 * Writes the entire provided configuration object to the match_config.json file.
 * @param newConfig - The complete new configuration object.
 */
export const updateMatchConfig = (newConfig: MatchConfig): void => {
  try {
    fs.writeFileSync(configPath, JSON.stringify(newConfig, null, 2), 'utf-8');
    // The file watcher will automatically reload the config
  } catch (error) {
    console.error("Error writing to match_config.json", error);
    throw new Error("Failed to write configuration file.");
  }
};

/**
 * Updates a single property of a specific rule within the configuration.
 * @param ruleType - The type of rule to patch ('field' or 'penalty').
 * @param identifier - The unique identifier for the rule (e.g., paymentField or condition).
 * @param propertyToUpdate - The key of the property to change.
 * @param newValue - The new value for the property.
 */
export const patchMatchConfig = (ruleType: 'field' | 'penalty', identifier: string, propertyToUpdate: string, newValue: any): void => {
  const currentConfig = getMatchConfig();
  let ruleFound = false;

  if (ruleType === 'field' && currentConfig.fields) {
    const ruleIndex = currentConfig.fields.findIndex(rule => rule.paymentField === identifier);
    if (ruleIndex !== -1) {
      (currentConfig.fields[ruleIndex] as any)[propertyToUpdate] = newValue;
      ruleFound = true;
    }
  } else if (ruleType === 'penalty' && currentConfig.structuralPenalties) {
    const ruleIndex = currentConfig.structuralPenalties.findIndex(rule => rule.condition === identifier);
    if (ruleIndex !== -1) {
      (currentConfig.structuralPenalties[ruleIndex] as any)[propertyToUpdate] = newValue;
      ruleFound = true;
    }
  }

  if (!ruleFound) {
    throw new Error(`Configuration rule of type '${ruleType}' with identifier '${identifier}' not found.`);
  }

  updateMatchConfig(currentConfig);
};

/**
 * Returns the currently loaded matching configuration.
 * @returns The match configuration object.
 */
export const getMatchConfig = (): MatchConfig => matchConfig;

// --- String Utility Functions ---

/**
 * Normalizes a URL by removing protocol, www prefix, and trailing slashes.
 * @param url - The URL string to normalize.
 * @returns The normalized URL string.
 */
export const normalizeWebsite = (url: string): string => {
  if (!url) return '';

  try {
    const u = new URL(url.includes('://') ? url : `http://${url}`);
    // Remove only the 'www.' prefix from the hostname, keep everything else
    const host = u.hostname.replace(/^www\./, '');
    // Rebuild without protocol, but keep host + pathname
    return `${host}${u.pathname}`.replace(/\/$/, '').toLowerCase();
  } catch {
    // Fallback for invalid URLs
    return url.trim().toLowerCase().replace(/^(https?:\/\/)?(www\.)?/, '').replace(/\/$/, '');
  }
};

/**
 * Extracts the root domain (e.g., 'example.com') from a URL.
 * @param url - The URL string.
 * @returns The root domain string.
 */
export const normalizeRootDomain = (url: string): string => {
  if (!url) return '';
  const normalized = normalizeWebsite(url);
  // This regex handles common TLDs and second-level domains like .co.uk
  const match = normalized.match(/[^./]+\.[^./]+$/);
  return match ? match[0] : normalized;
};


// --- Initialization and File Watching ---

// Load the configuration when the module is first imported
loadConfig();

// Watch the config file for changes and reload it automatically
fs.watchFile(configPath, (curr, prev) => {
  if (curr.mtime !== prev.mtime) {
    console.log('match_config.json changed. Reloading...');
    loadConfig();
  }
});
