const fs = require('fs');
const path = require('path');

let matchConfig;
const configPath = path.resolve(process.cwd(), 'match_config.json');

/**
 * Reads and parses the match_config.json file from disk.
 * If the file is missing or corrupt, it falls back to a default config.
 */
const loadConfig = () => {
  try {
    const rawData = fs.readFileSync(configPath, 'utf-8');
    matchConfig = JSON.parse(rawData);
    console.log('Successfully loaded matching configuration.');
  } catch (error) {
    console.error('Failed to load match_config.json. Using default fallback.', error);
    matchConfig = { fields: [], temporalRules: {}, structuralPenalties: [] };
  }
};

/**
 * Writes an entire configuration object to the match_config.json file.
 * @param {object} newConfig The complete new configuration object.
 */
const updateMatchConfig = (newConfig) => {
    try {
        fs.writeFileSync(configPath, JSON.stringify(newConfig, null, 2), 'utf-8');
    } catch (error) {
        console.error("Error writing to match_config.json", error);
        throw new Error("Failed to write configuration file.");
    }
}

/**
 * Finds a specific rule within the config and updates one of its properties.
 * @param {string} ruleType The type of rule to update ('field', 'penalty', or 'temporal').
 * @param {string} identifier The unique identifier for the rule (e.g., a paymentField or condition).
 * @param {string} propertyToUpdate The name of the property to change (e.g., 'weight').
 * @param {*} newValue The new value for the property.
 */
const patchMatchConfig = (ruleType, identifier, propertyToUpdate, newValue) => {
    const currentConfig = getMatchConfig();
    let ruleFound = false;

    if (ruleType === 'field') {
        const ruleIndex = currentConfig.fields.findIndex(rule => rule.paymentField === identifier);
        if (ruleIndex !== -1) {
            currentConfig.fields[ruleIndex][propertyToUpdate] = newValue;
            ruleFound = true;
        }
    } else if (ruleType === 'penalty') {
        const ruleIndex = currentConfig.structuralPenalties?.findIndex(rule => rule.condition === identifier);
        if (ruleIndex !== -1 && ruleIndex !== undefined) {
            currentConfig.structuralPenalties[ruleIndex][propertyToUpdate] = newValue;
            ruleFound = true;
        }
    } else if (ruleType === 'temporal') {
        const temporalRule = currentConfig.temporalRules?.[identifier];
        if(temporalRule) {
            temporalRule[propertyToUpdate] = newValue;
            ruleFound = true;
        }
    }

    if (!ruleFound) {
        throw new Error(`Configuration rule of type '${ruleType}' with identifier '${identifier}' not found.`);
    }

    // Save the entire modified configuration object back to the file
    updateMatchConfig(currentConfig);
};

// Initial load on server start
loadConfig();

// Watch the file for changes and reload it dynamically without needing a server restart.
fs.watchFile(configPath, (curr, prev) => {
  if (curr.mtime !== prev.mtime) {
    console.log('match_config.json changed. Reloading...');
    loadConfig();
  }
});

/**
 * Returns the currently loaded matching configuration.
 * @returns {object} The matchConfig object.
 */
const getMatchConfig = () => matchConfig;

// --- Normalization functions ---
const normalizeWebsite = (url) => {
    if (!url) return '';
    return url.trim().toLowerCase().replace(/^(https?:\/\/)?(www\.)?/, '').replace(/\/$/, '');
};

const normalizeRootDomain = (url) => {
    if (!url) return '';
    const normalized = normalizeWebsite(url);
    const match = normalized.match(/[^.]+\.[^.]+$/);
    return match ? match[0] : normalized;
};

module.exports = {
  getMatchConfig,
  updateMatchConfig,
  patchMatchConfig,
  normalizeWebsite,
  normalizeRootDomain
};
