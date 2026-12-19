import crypto from 'crypto';
import { prisma } from '../config/prisma.client.js';

// Function to hash an API key using SHA-256 (must match hashApiKey in apikey.service.js)
const hashApiKey = (apiKey) => {
    return crypto.createHash('sha256').update(apiKey).digest('hex');
};

const apiKeyMiddleware = async (req, res, next) => {
    try {
        //read apikey from headers
        const apiKey = req.headers['x-api-key']; // Assuming the API key is sent in the 'x-api-key' header
        if (!apiKey) {
            return res.status(401).json({message: 'API key missing'});
        }

        const keyHash = hashApiKey(apiKey);

        const apiKeyRecord = await prisma.aPIKey.findUnique({
            where: {
                keyHash,
            },
            include: {
                project: true
            }
        });
        if (!apiKeyRecord) {
            return res.status(403).json({message: 'Invalid API key'});
        }
        if(apiKeyRecord.status !== 'ACTIVE') {
            return res.status(403).json({message: 'API key revoked'});
        }

        if (!apiKeyRecord.project) {
            return res.status(403).json({message: 'Associated project not found'});
        }
        if(apiKeyRecord.project.status != 'ACTIVE') {
            return res.status(403).json({message: 'Project is not active'});
        }
        req.project = apiKeyRecord.project; // Attach project info to request object
        req.apiKey = apiKeyRecord; // Attach apiKey info to request object
        next();

    } catch (error) {
        next(error);
    }
};

export default apiKeyMiddleware;