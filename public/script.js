// Get DOM elements
const shopifyForm = document.getElementById('shopifyForm');
const shopInput = document.getElementById('shopInput');
const connectBtn = document.getElementById('connectBtn');
const btnText = document.getElementById('btnText');
const btnSpinner = document.getElementById('btnSpinner');
const connectionStatus = document.getElementById('connectionStatus');
const connectionInfo = document.getElementById('connectionInfo');
const connectedShop = document.getElementById('connectedShop');
const logPanel = document.getElementById('logPanel');

let initialMessageCleared = false;

// Check URL parameters for connection success
window.addEventListener('DOMContentLoaded', () => {
    const urlParams = new URLSearchParams(window.location.search);
    const shop = urlParams.get('shop');
    const connected = urlParams.get('connected');
    
    if (connected === 'true' && shop) {
        showConnectionSuccess(shop);
        fetchLogs(); // Immediately fetch logs
    }
    
    // Check existing connection status
    checkConnectionStatus();
});

// Shopify connection form handler
shopifyForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    
    const shop = shopInput.value.trim();
    if (!shop) return;
    
    // Validate shop format
    if (!shop.endsWith('.myshopify.com')) {
        showMessage('Please enter a valid Shopify domain (e.g., your-store.myshopify.com)', 'error');
        return;
    }
    
    // Show loading state
    setButtonState('loading');
    showMessage('Redirecting to Shopify for authentication...', 'info');
    
    try {
        // Redirect to OAuth endpoint
        window.location.href = `/auth/shopify?shop=${encodeURIComponent(shop)}`;
    } catch (error) {
        console.error('Connection error:', error);
        setButtonState('error');
        showMessage('Connection failed. Please try again.', 'error');
    }
});

// Check connection status
async function checkConnectionStatus() {
    try {
        const response = await fetch('/api/connection-status');
        const data = await response.json();
        
        if (data.connected && data.shop) {
            showConnectionSuccess(data.shop);
        }
    } catch (error) {
        // Server might not be ready yet, ignore
    }
}

function showConnectionSuccess(shop) {
    connectionInfo.style.display = 'block';
    connectedShop.textContent = shop;
    shopInput.value = shop;
    setButtonState('connected');
    showMessage('✅ Successfully connected to Shopify!', 'success');
}

function setButtonState(state) {
    switch (state) {
        case 'loading':
            btnText.textContent = 'Connecting...';
            btnSpinner.style.display = 'inline';
            connectBtn.disabled = true;
            break;
        case 'connected':
            btnText.textContent = 'Connected ✓';
            btnSpinner.style.display = 'none';
            connectBtn.disabled = true;
            connectBtn.style.background = '#10b981';
            break;
        case 'error':
            btnText.textContent = 'Connect Shopify';
            btnSpinner.style.display = 'none';
            connectBtn.disabled = false;
            break;
        default:
            btnText.textContent = 'Connect Shopify';
            btnSpinner.style.display = 'none';
            connectBtn.disabled = false;
    }
}

function showMessage(message, type) {
    connectionStatus.textContent = message;
    connectionStatus.className = `status-message ${type}`;
    connectionStatus.style.display = 'block';
    
    if (type === 'success' || type === 'error') {
        setTimeout(() => {
            connectionStatus.style.display = 'none';
        }, 5000);
    }
}

// Function to add a new message to the log panel
function addLogMessage(message) {
    if (!initialMessageCleared) {
        logPanel.innerHTML = '';
        initialMessageCleared = true;
    }

    const logEntry = document.createElement('p');
    logEntry.className = 'log-message success';
    logEntry.textContent = `[${new Date().toLocaleTimeString()}] ${message}`;
    logPanel.prepend(logEntry);
}

// Function to fetch logs from your backend server
async function fetchLogs() {
    try {
        const response = await fetch('/logs');
        if (!response.ok) return;
        
        const logs = await response.json();
        logPanel.innerHTML = '';
        initialMessageCleared = true;

        if (logs.length === 0) {
            logPanel.innerHTML = '<p class="log-message info">Waiting for new events...</p>';
            initialMessageCleared = false;
        } else {
            logs.forEach(log => {
                const logEntry = document.createElement('p');
                logEntry.className = 'log-message success';
                logEntry.textContent = `[${new Date(log.timestamp).toLocaleTimeString()}] ${log.message}`;
                logPanel.appendChild(logEntry);
            });
        }
    } catch (error) {
        // Silent fail if backend isn't ready
    }
}

// Poll the backend for new logs every 3 seconds
setInterval(fetchLogs, 3000);