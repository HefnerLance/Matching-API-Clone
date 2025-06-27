const { getMatchConfig, updateMatchConfig, patchMatchConfig } = require('../services/config.service');

/**
 * Handles the GET request to retrieve the current matching configuration.
 */
const handleGetConfig = (req, res) => {
    try {
        const config = getMatchConfig();
        res.status(200).json(config);
    } catch (error) {
        console.error('Error getting match config:', error);
        res.status(500).json({ error: 'Failed to retrieve configuration.' });
    }
};

/**
 * Handles the PUT request to update the matching configuration.
 */
const handleUpdateConfig = (req, res) => {
    try {
        const newConfig = req.body;
        if (!newConfig || !Array.isArray(newConfig.fields)) {
            return res.status(400).json({ error: 'Invalid configuration format provided.' });
        }
        updateMatchConfig(newConfig);
        res.status(200).json({ message: 'Configuration updated successfully. It will be reloaded on the server.' });
    } catch (error) {
        console.error('Error updating match config:', error);
        res.status(500).json({ error: 'Failed to update configuration.' });
    }
};

/**
 * Handles the PATCH request to update a single value in the matching configuration.
 * Can update 'field' rules or 'penalty' rules.
 */
const handlePatchConfig = (req, res) => {
    try {
        const { ruleType, identifier, property, value } = req.body;
        if (!ruleType || !identifier || !property || value === undefined) {
            return res.status(400).json({ error: 'Request body must include ruleType, identifier, property, and value.' });
        }
        patchMatchConfig(ruleType, identifier, property, value);
        res.status(200).json({ message: `Configuration for '${identifier}' updated successfully.`});
    } catch (error) {
        console.error('Error patching match config:', error);
        res.status(500).json({ error: error.message });
    }
}

module.exports = {
    handleGetConfig,
    handleUpdateConfig,
    handlePatchConfig
};
