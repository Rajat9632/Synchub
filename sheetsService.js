const { google } = require('googleapis');
const fs = require('fs');

// Path to your credentials file
const CREDENTIALS_PATH = './credentials.json';

// The ID of the Google Sheet
const SPREADSHEET_ID = '14RVKlDSfqctZ8e6q-KW11OVqYnhcNnlPDL7NCZ92vOQ';

// The permissions your app needs
const SCOPES = ['https://www.googleapis.com/auth/spreadsheets'];

/**
 * Appends a new row of data to the Google Sheet.
 * @param {Array<string|number>} rowData - An array of values to add. e.g., ['#1001', 'John Doe', 49.99]
 */
async function addRowToSheet(rowData) {
    try {
        // Check if credentials file exists
        if (!fs.existsSync(CREDENTIALS_PATH)) {
            console.log('⚠️ Google Sheets credentials not found. Skipping Sheets integration.');
            return;
        }

        const credentials = JSON.parse(fs.readFileSync(CREDENTIALS_PATH, 'utf8'));
        
        // Create auth client using the credentials option (not keyFilename)
        const auth = new google.auth.GoogleAuth({
            credentials: credentials,
            scopes: SCOPES,
        });

        const sheets = google.sheets({ version: 'v4', auth });
        
        await sheets.spreadsheets.values.append({
            spreadsheetId: SPREADSHEET_ID,
            range: 'Sheet1!A:A', // Appends to the first empty row
            valueInputOption: 'USER_ENTERED',
            resource: {
                values: [rowData],
            },
        });
        console.log('✅ Successfully added row to Google Sheets.');
    } catch (error) {
        console.error('❌ Error updating Google Sheets:', error.message);
    }
}

// Make the function available to other files
module.exports = { addRowToSheet };