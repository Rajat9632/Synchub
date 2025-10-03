const express = require('express');
const cookieParser = require('cookie-parser');
const session = require('express-session');
const path = require('path');
require('dotenv').config();

const { addRowToSheet } = require('./sheetsService.js');

const app = express();
const PORT = process.env.PORT || 3000; // Changed from 8080 to 3000

// Middleware
app.use(cookieParser());
app.use(session({
  secret: process.env.SESSION_SECRET || 'dev-secret-change-in-production',
  resave: false,
  saveUninitialized: false,
  cookie: { secure: false }
}));

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static('public'));

// Store active sessions (in production, use a database)
const activeSessions = new Map();
const eventLogs = [];

// ------------------------------------------------------------------
// 1. REAL OAUTH FLOW - WITH CORRECT SCOPES
// ------------------------------------------------------------------
app.get('/auth/shopify', (req, res) => {
    try {
        const shop = req.query.shop;
        
        if (!shop) {
            return res.status(400).send('Shop parameter is required. Example: ?shop=your-store.myshopify.com');
        }

        // Validate shop domain
        if (!shop.includes('.myshopify.com')) {
            return res.status(400).send('Please enter a valid Shopify domain (e.g., your-store.myshopify.com)');
        }

        console.log(`🔗 Starting REAL OAuth for: ${shop}`);

        // CORRECT SCOPES for orders access
        const scopes = 'read_orders,write_orders';
        
        // Real OAuth URL with correct scopes
        const authUrl = `https://${shop}/admin/oauth/authorize?` +
            `client_id=${process.env.SHOPIFY_API_KEY}&` +
            `scope=${scopes}&` +
            `redirect_uri=${encodeURIComponent(process.env.HOST + '/auth/shopify/callback')}&` +
            `state=${Math.random().toString(36).substring(7)}`;

        console.log(`✅ Redirecting to REAL Shopify OAuth with scopes: ${scopes}`);
        res.redirect(authUrl);

    } catch (error) {
        console.error('❌ OAuth start error:', error);
        res.status(500).send(`OAuth failed: ${error.message}`);
    }
});

// ------------------------------------------------------------------
// 2. REAL OAUTH CALLBACK - WITH POLLING FALLBACK
// ------------------------------------------------------------------
app.get('/auth/shopify/callback', async (req, res) => {
    try {
        const { shop, code, state } = req.query;
        
        console.log(`🔄 Real OAuth callback received for: ${shop}`);
        console.log('   - Authorization code:', code ? '✅ Received' : '❌ Missing');

        if (!shop || !code) {
            return res.status(400).send('Missing shop or authorization code');
        }

        // Exchange authorization code for access token
        const accessToken = await exchangeCodeForAccessToken(shop, code);
        
        if (!accessToken) {
            throw new Error('Failed to get access token');
        }

        console.log(`✅ Real OAuth successful for: ${shop}`);
        console.log(`   - Access Token: ${accessToken ? '✅ Received' : '❌ Missing'}`);

        // Store the real session with access token
        const sessionData = {
            shop: shop,
            accessToken: accessToken,
            connected: true,
            connectedAt: new Date()
        };
        
        activeSessions.set(shop, sessionData);
        req.session.shop = shop;
        req.session.accessToken = accessToken;

        // Try to register webhooks first
        console.log('🔧 Attempting to register webhooks...');
        const webhookResult = await registerWebhook(shop, accessToken);

        let connectionMethod = 'webhooks';
        
        // If webhooks fail, start polling as fallback
        if (webhookResult.error || webhookResult.test) {
            console.log('🔄 Webhooks not available, starting order polling...');
            const pollingResult = startOrderPollingForShop(shop, accessToken);
            connectionMethod = 'polling';
            
            const logMessage = {
                message: `✅ Connected to ${shop}. Using order polling (checks every 30 seconds).`,
                timestamp: new Date()
            };
            eventLogs.unshift(logMessage);
        } else {
            const logMessage = {
                message: `✅ Connected to ${shop}. Webhooks registered successfully.`,
                timestamp: new Date()
            };
            eventLogs.unshift(logMessage);
        }

        console.log(`🎯 ${shop} will receive orders via: ${connectionMethod}`);
        
        res.redirect(`/?shop=${shop}&connected=true&method=${connectionMethod}`);

    } catch (error) {
        console.error('❌ Real OAuth callback error:', error);
        
        const logMessage = {
            message: `❌ Failed to connect: ${error.message}`,
            timestamp: new Date()
        };
        eventLogs.unshift(logMessage);
        
        res.status(500).send(`Authentication failed: ${error.message}`);
    }
});

// ------------------------------------------------------------------
// 3. EXCHANGE CODE FOR ACCESS TOKEN
// ------------------------------------------------------------------
async function exchangeCodeForAccessToken(shop, code) {
    try {
        const response = await fetch(`https://${shop}/admin/oauth/access_token`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                client_id: process.env.SHOPIFY_API_KEY,
                client_secret: process.env.SHOPIFY_API_SECRET,
                code: code
            })
        });

        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }

        const data = await response.json();
        return data.access_token;
        
    } catch (error) {
        console.error('❌ Error exchanging code for token:', error);
        throw error;
    }
}

// ------------------------------------------------------------------
// 4. REST API WEBHOOK REGISTRATION WITH CORRECT TOPIC
// ------------------------------------------------------------------
async function registerWebhook(shop, accessToken) {
    try {
        const webhookAddress = `${process.env.HOST}/webhooks/orders/create`;
        
        console.log('🔧 Registering webhook via REST API for:', shop);
        console.log('   Webhook URL:', webhookAddress);

        // Try different topic formats
        const topicVariants = [
            'orders/create',           // Standard format
            'ORDERS_CREATE',           // GraphQL format
            'order/create',            // Alternative format
            'orders_create'            // Underscore format
        ];

        for (const topic of topicVariants) {
            console.log(`   Trying topic: ${topic}`);
            
            const response = await fetch(`https://${shop}/admin/api/2024-10/webhooks.json`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-Shopify-Access-Token': accessToken
                },
                body: JSON.stringify({
                    webhook: {
                        topic: topic,
                        address: webhookAddress,
                        format: 'json'
                    }
                })
            });

            const responseData = await response.json();
            
            console.log(`   Response for ${topic}:`, {
                status: response.status,
                data: responseData
            });

            if (response.status === 201) {
                console.log(`✅ Webhook registered successfully with topic: ${topic}`);
                return { success: true, webhook: responseData.webhook, topic: topic };
            } else if (response.status === 422) {
                console.log(`❌ Topic ${topic} failed:`, responseData.errors);
                continue; // Try next topic variant
            }
        }

        // If all topics fail, try a basic webhook to test connectivity
        console.log('🔄 All order topics failed, trying app/uninstalled as test...');
        
        const testResponse = await fetch(`https://${shop}/admin/api/2024-10/webhooks.json`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-Shopify-Access-Token': accessToken
            },
            body: JSON.stringify({
                webhook: {
                    topic: 'app/uninstalled',
                    address: webhookAddress,
                    format: 'json'
                }
            })
        });

        const testData = await testResponse.json();
        
        if (testResponse.status === 201) {
            console.log('✅ Test webhook (app/uninstalled) registered successfully');
            return { success: true, webhook: testData.webhook, topic: 'app/uninstalled', test: true };
        } else {
            console.log('❌ Even test webhook failed:', testData);
            return { error: 'Cannot register any webhooks. Check app permissions.' };
        }
        
    } catch (error) {
        console.error('❌ Webhook registration error:', error.message);
        return { error: error.message };
    }
}

// ------------------------------------------------------------------
// 5. REAL WEBHOOK HANDLER
// ------------------------------------------------------------------
app.post('/webhooks/orders/create', async (req, res) => {
    try {
        // Verify webhook (simplified - in production, verify HMAC)
        const hmac = req.headers['x-shopify-hmac-sha256'];
        const shop = req.headers['x-shopify-shop-domain'];
        
        console.log(`📨 REAL Webhook received from: ${shop}`);

        const order = req.body;
        
        const logMessage = {
            message: `🛍️ REAL New order #${order.order_number} from ${order.contact_email}. Total: ${order.total_price} ${order.currency}.`,
            timestamp: new Date()
        };

        eventLogs.unshift(logMessage);
        if (eventLogs.length > 20) eventLogs.pop();

        // Add to Google Sheets
        try {
            const rowData = [
                order.order_number,
                order.contact_email,
                order.total_price,
                order.currency,
                new Date(order.created_at).toLocaleString(),
                order.financial_status,
                shop // Add shop name to track which store
            ];
            await addRowToSheet(rowData);
            console.log('✅ Real order added to Google Sheets');
        } catch (sheetsError) {
            console.error('❌ Google Sheets error:', sheetsError);
        }

        res.status(200).send('Webhook processed');

    } catch (error) {
        console.error('❌ Webhook processing error:', error);
        res.status(500).send('Webhook processing failed');
    }
});

// ------------------------------------------------------------------
// ORDER POLLING SYSTEM
// ------------------------------------------------------------------
const polledOrders = new Map(); // shop -> Set of processed order IDs

function startOrderPollingForShop(shop, accessToken) {
    console.log(`🔍 Starting order polling for: ${shop}`);
    
    if (!polledOrders.has(shop)) {
        polledOrders.set(shop, new Set());
    }
    
    const shopProcessedOrders = polledOrders.get(shop);
    
    // Poll immediately first time
    pollOrders(shop, accessToken, shopProcessedOrders);
    
    // Then poll every 30 seconds
    const pollInterval = setInterval(() => {
        pollOrders(shop, accessToken, shopProcessedOrders);
    }, 30000); // 30 seconds
    
    // Store interval so we can clear it later if needed
    if (!global.pollIntervals) {
        global.pollIntervals = new Map();
    }
    global.pollIntervals.set(shop, pollInterval);
    
    return { success: true, method: 'polling', interval: '30s' };
}

async function pollOrders(shop, accessToken, processedOrders) {
    try {
        console.log(`🔍 Polling orders for: ${shop}`);
        
        const response = await fetch(`https://${shop}/admin/api/2024-10/orders.json?status=any&limit=5&order=created_at desc`, {
            headers: {
                'X-Shopify-Access-Token': accessToken
            }
        });

        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }

        const data = await response.json();
        
        if (data.orders && data.orders.length > 0) {
            let newOrdersCount = 0;
            
            // Process orders from newest to oldest
            for (const order of data.orders) {
                // Check if we've already processed this order
                if (!processedOrders.has(order.id)) {
                    processedOrders.add(order.id);
                    newOrdersCount++;
                    
                    console.log(`📦 New polled order: #${order.order_number} from ${order.contact_email}`);
                    
                    const logMessage = {
                        message: `🛍️ New Order #${order.order_number} from ${order.contact_email}. Total: ${order.total_price} ${order.currency}.`,
                        timestamp: new Date()
                    };

                    eventLogs.unshift(logMessage);
                    if (eventLogs.length > 20) eventLogs.pop();

                    // Add to Google Sheets
                    try {
                        const rowData = [
                            order.order_number,
                            order.contact_email,
                            order.total_price,
                            order.currency,
                            new Date(order.created_at).toLocaleString(),
                            order.financial_status,
                            shop,
                            'POLLED' // Mark as polled
                        ];
                        await addRowToSheet(rowData);
                        console.log('✅ Order added to Google Sheets via polling');
                    } catch (sheetsError) {
                        console.error('❌ Google Sheets error:', sheetsError);
                    }
                }
            }
            
            if (newOrdersCount > 0) {
                console.log(`✅ Found ${newOrdersCount} new orders for ${shop}`);
            }
        } else {
            console.log(`📭 No orders found for ${shop}`);
        }
    } catch (error) {
        console.error(`❌ Order polling error for ${shop}:`, error.message);
    }
}

// ------------------------------------------------------------------
// ADDITIONAL ROUTES
// ------------------------------------------------------------------

// Logs endpoint
app.get('/logs', (req, res) => {
    res.json({
        logs: eventLogs,
        activeSessions: Array.from(activeSessions.keys()),
        timestamp: new Date().toISOString()
    });
});

// Health check
app.get('/health', (req, res) => {
    res.json({ 
        status: 'OK', 
        timestamp: new Date().toISOString(),
        port: PORT,
        environment: process.env.NODE_ENV || 'development'
    });
});

// Connection status
app.get('/api/connection-status', (req, res) => {
    const shop = req.query.shop;
    if (!shop) {
        return res.status(400).json({ error: 'Shop parameter required' });
    }
    
    const session = activeSessions.get(shop);
    res.json({
        connected: !!session,
        shop: shop,
        connectedAt: session ? session.connectedAt : null,
        method: session ? 'webhooks/polling' : 'not connected'
    });
});

// Webhook debug endpoint
app.get('/debug/webhooks', async (req, res) => {
    try {
        const shop = req.query.shop;
        if (!shop) {
            return res.status(400).send('Shop parameter required');
        }

        const session = activeSessions.get(shop);
        if (!session || !session.accessToken) {
            return res.status(400).send('No active session found for this shop');
        }

        const response = await fetch(`https://${shop}/admin/api/2024-10/webhooks.json`, {
            headers: {
                'X-Shopify-Access-Token': session.accessToken
            }
        });

        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }

        const data = await response.json();
        
        res.json({
            shop: shop,
            webhooks: data.webhooks,
            webhookCount: data.webhooks ? data.webhooks.length : 0
        });

    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ------------------------------------------------------------------
// SINGLE SERVER START - NO DUPLICATES
// ------------------------------------------------------------------

// Only start the server once - this is the ONLY app.listen() call
const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`🚀 Server running on port ${PORT}`);
    console.log(`✅ Railway deployment ready`);
    console.log(`🔗 OAuth enabled for any Shopify store`);
});

// Handle server errors gracefully
server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
        console.log(`❌ Port ${PORT} is busy, trying port 0 (random available port)...`);
        const newServer = app.listen(0, '0.0.0.0', () => {
            console.log(`✅ Server started on random port: ${newServer.address().port}`);
        });
    } else {
        console.error('❌ Server error:', err);
    }
});

// Export app for testing
module.exports = app;