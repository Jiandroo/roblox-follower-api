// server.js - Your External Follower API Server
// This runs on Render.com (or any Node.js hosting)

const express = require('express');
const axios = require('axios');
const app = express();
const PORT = process.env.PORT || 3000;

// Cache configuration
const cache = new Map();
const CACHE_DURATION = 30 * 60 * 1000; // 30 minutes in milliseconds

// Rate limiting for safety
const requestCounts = new Map();
const MAX_REQUESTS_PER_MINUTE = 60;

// Middleware
app.use(express.json());

// Rate limiting middleware
function rateLimiter(req, res, next) {
    const ip = req.ip;
    const now = Date.now();
    
    if (!requestCounts.has(ip)) {
        requestCounts.set(ip, []);
    }
    
    const requests = requestCounts.get(ip).filter(time => now - time < 60000);
    
    if (requests.length >= MAX_REQUESTS_PER_MINUTE) {
        return res.status(429).json({ 
            success: false, 
            error: 'Rate limit exceeded. Max 60 requests per minute.' 
        });
    }
    
    requests.push(now);
    requestCounts.set(ip, requests);
    next();
}

app.use(rateLimiter);

// Health check endpoint
app.get('/', (req, res) => {
    res.json({ 
        status: 'running',
        message: 'Roblox Follower API Server',
        endpoints: {
            getFollowers: '/api/followers/:userId',
            getMultiple: '/api/followers/batch (POST with body: {userIds: []})'
        }
    });
});

// Get follower count for a single user
app.get('/api/followers/:userId', async (req, res) => {
    const userId = req.params.userId;
    
    // Validate userId
    if (!userId || isNaN(userId)) {
        return res.status(400).json({ 
            success: false, 
            error: 'Invalid userId' 
        });
    }
    
    try {
        // Check cache first
        const cached = cache.get(userId);
        if (cached && Date.now() - cached.timestamp < CACHE_DURATION) {
            console.log(`[CACHE HIT] User ${userId}: ${cached.count} followers`);
            return res.json({
                success: true,
                userId: parseInt(userId),
                followers: cached.count,
                cached: true,
                cachedAt: new Date(cached.timestamp).toISOString()
            });
        }
        
        // Fetch from Roblox API
        console.log(`[FETCHING] User ${userId}...`);
        const response = await axios.get(
            `https://friends.roblox.com/v1/users/${userId}/followers/count`,
            { timeout: 5000 }
        );
        
        const followerCount = response.data.count;
        
        // Store in cache
        cache.set(userId, {
            count: followerCount,
            timestamp: Date.now()
        });
        
        console.log(`[SUCCESS] User ${userId}: ${followerCount} followers`);
        
        res.json({
            success: true,
            userId: parseInt(userId),
            followers: followerCount,
            cached: false,
            fetchedAt: new Date().toISOString()
        });
        
    } catch (error) {
        console.error(`[ERROR] User ${userId}:`, error.message);
        
        // If API fails but we have old cache, use it
        const oldCache = cache.get(userId);
        if (oldCache) {
            console.log(`[FALLBACK] Using stale cache for user ${userId}`);
            return res.json({
                success: true,
                userId: parseInt(userId),
                followers: oldCache.count,
                cached: true,
                stale: true,
                cachedAt: new Date(oldCache.timestamp).toISOString()
            });
        }
        
        res.status(500).json({ 
            success: false, 
            error: 'Failed to fetch follower count',
            userId: parseInt(userId)
        });
    }
});

// Batch endpoint - get multiple users at once
app.post('/api/followers/batch', async (req, res) => {
    const { userIds } = req.body;
    
    if (!Array.isArray(userIds) || userIds.length === 0) {
        return res.status(400).json({ 
            success: false, 
            error: 'userIds must be a non-empty array' 
        });
    }
    
    if (userIds.length > 50) {
        return res.status(400).json({ 
            success: false, 
            error: 'Maximum 50 users per batch request' 
        });
    }
    
    try {
        const results = await Promise.all(
            userIds.map(async (userId) => {
                try {
                    // Check cache
                    const cached = cache.get(String(userId));
                    if (cached && Date.now() - cached.timestamp < CACHE_DURATION) {
                        return {
                            userId: parseInt(userId),
                            followers: cached.count,
                            cached: true
                        };
                    }
                    
                    // Fetch from API
                    const response = await axios.get(
                        `https://friends.roblox.com/v1/users/${userId}/followers/count`,
                        { timeout: 5000 }
                    );
                    
                    const count = response.data.count;
                    
                    // Cache it
                    cache.set(String(userId), {
                        count: count,
                        timestamp: Date.now()
                    });
                    
                    return {
                        userId: parseInt(userId),
                        followers: count,
                        cached: false
                    };
                    
                } catch (error) {
                    // Try old cache on error
                    const oldCache = cache.get(String(userId));
                    if (oldCache) {
                        return {
                            userId: parseInt(userId),
                            followers: oldCache.count,
                            cached: true,
                            stale: true
                        };
                    }
                    
                    return {
                        userId: parseInt(userId),
                        error: 'Failed to fetch',
                        followers: 0
                    };
                }
            })
        );
        
        res.json({
            success: true,
            results: results
        });
        
    } catch (error) {
        console.error('[BATCH ERROR]:', error.message);
        res.status(500).json({ 
            success: false, 
            error: 'Batch request failed' 
        });
    }
});

// Clear cache endpoint (optional, for testing)
app.post('/api/cache/clear', (req, res) => {
    cache.clear();
    res.json({ 
        success: true, 
        message: 'Cache cleared' 
    });
});

// Start server
app.listen(PORT, () => {
    console.log(`🚀 Follower API Server running on port ${PORT}`);
    console.log(`📊 Cache duration: ${CACHE_DURATION / 1000 / 60} minutes`);
    console.log(`⚡ Rate limit: ${MAX_REQUESTS_PER_MINUTE} requests/minute per IP`);
});

// Cleanup old rate limit data every 5 minutes
setInterval(() => {
    const now = Date.now();
    for (const [ip, times] of requestCounts.entries()) {
        const recent = times.filter(time => now - time < 60000);
        if (recent.length === 0) {
            requestCounts.delete(ip);
        } else {
            requestCounts.set(ip, recent);
        }
    }
}, 5 * 60 * 1000);
