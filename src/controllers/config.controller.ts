const configService = require('../services/config.service');

const handleGetConfig = (req: any, res: any) => {
    try {
        const config = configService.getMatchConfig();
        res.status(200).json(config);
    } catch (error: any) {
        res.status(500).json({ error: 'Failed to retrieve configuration.' });
    }
};

const handleUpdateConfig = (req: any, res: any) => {
    try {
        const newConfig = req.body;
        const hasFields = Array.isArray(newConfig.fields);
        const hasTemporalRules = typeof newConfig.temporalRules === 'object' && newConfig.temporalRules !== null;
        if (!newConfig || !hasFields || !hasTemporalRules) {
            return res.status(400).json({
                error: 'Invalid configuration format provided.'
            });
        }
        configService.updateMatchConfig(newConfig);
        res.status(200).json({ message: 'Configuration updated successfully.' });
    } catch (error: any) {
        res.status(500).json({ error: 'Failed to update configuration.' });
    }
};

const handlePatchConfig = (req: any, res: any) => {
    try {
        const { ruleType, identifier, property, value } = req.body;
        if (!ruleType || !identifier || !property || value === undefined) {
            return res.status(400).json({ error: 'Request body must include ruleType, identifier, property, and value.' });
        }
        configService.patchMatchConfig(ruleType, identifier, property, value);
        res.status(200).json({ message: `Configuration for '${identifier}' updated successfully.`});
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
}

module.exports = {
    handleGetConfig,
    handleUpdateConfig,
    handlePatchConfig
};
