// Vercel 部署建置腳本：從環境變數自動產生 config.js
const fs = require('fs');
const path = require('path');

const env = {
    FIREBASE_API_KEY: process.env.FIREBASE_API_KEY || '',
    FIREBASE_AUTH_DOMAIN: process.env.FIREBASE_AUTH_DOMAIN || '',
    FIREBASE_DATABASE_URL: process.env.FIREBASE_DATABASE_URL || '',
    FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID || '',
    FIREBASE_STORAGE_BUCKET: process.env.FIREBASE_STORAGE_BUCKET || '',
    FIREBASE_MESSAGING_SENDER_ID: process.env.FIREBASE_MESSAGING_SENDER_ID || '',
    FIREBASE_APP_ID: process.env.FIREBASE_APP_ID || '',
    FIREBASE_MEASUREMENT_ID: process.env.FIREBASE_MEASUREMENT_ID || ''
};

const content = `// Auto-generated at build time from environment variables\nwindow.ENV = ${JSON.stringify(env, null, 4)};\n`;
fs.writeFileSync(path.join(__dirname, 'config.js'), content, 'utf8');
console.log('Generated config.js from environment variables.');
