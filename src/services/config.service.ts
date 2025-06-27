const fs = require('fs');
const path = require('path');

let matchConfig: any;
const configPath = path.resolve(process.cwd(), 'match_config.json');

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

const updateMatchConfig = (newConfig: any) => {
    try {
        fs.writeFileSync(configPath, JSON.stringify(newConfig, null, 2), 'utf-8');
    } catch (error) {
        console.error("Error writing to match_config.json", error);
        throw new Error("Failed to write configuration file.");
    }
}

const patchMatchConfig = (ruleType: any, identifier: any, propertyToUpdate: any, newValue: any) => {
    const currentConfig = getMatchConfig();
    let ruleFound = false;

    if (ruleType === 'field' && currentConfig.fields) {
        const ruleIndex = currentConfig.fields.findIndex((rule: any) => rule.paymentField === identifier);
        if (ruleIndex !== -1) {
            (currentConfig.fields[ruleIndex] as any)[propertyToUpdate] = newValue;
            ruleFound = true;
        }
    } else if (ruleType === 'penalty' && currentConfig.structuralPenalties) {
        // FIX: Added a check to ensure structuralPenalties exists before using it.
        const ruleIndex = currentConfig.structuralPenalties.findIndex((rule: any) => rule.condition === identifier);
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

loadConfig();

fs.watchFile(configPath, (curr: any, prev: any) => {
  if (curr.mtime !== prev.mtime) {
    console.log('match_config.json changed. Reloading...');
    loadConfig();
  }
});

const getMatchConfig = () => matchConfig;

const normalizeWebsite = (url: any) => {
    if (!url) return '';
    return url.trim().toLowerCase().replace(/^(https?:\/\/)?(www\.)?/, '').replace(/\/$/, '');
};

const normalizeRootDomain = (url: any) => {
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
