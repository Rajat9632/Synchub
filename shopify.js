const { Shopify } = require('@shopify/shopify-api');
require('dotenv').config();

// Check if we're using the right version of the package
console.log('📦 Shopify API package loaded');

// Simple configuration without Context.initialize
const shopifyConfig = {
  apiKey: process.env.SHOPIFY_API_KEY,
  apiSecret: process.env.SHOPIFY_API_SECRET,
  scopes: process.env.SCOPES || 'read_orders,write_orders',
  hostName: process.env.HOST?.replace(/https?:\/\//, '') || 'localhost:3000',
};

console.log('🔧 Shopify Configuration:');
console.log('   - API Key:', shopifyConfig.apiKey ? '✅ Set' : '❌ Missing');
console.log('   - API Secret:', shopifyConfig.apiSecret ? '✅ Set' : '❌ Missing');
console.log('   - Host:', shopifyConfig.hostName);
console.log('   - Scopes:', shopifyConfig.scopes);

module.exports = { Shopify, shopifyConfig };