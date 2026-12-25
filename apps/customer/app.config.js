const fs = require('fs');
const path = require('path');

// google-services.json comes from the free Firebase project (needed for notifications on Android).
// It is added only when present, so the app still builds without it, just without notifications.
module.exports = ({ config }) => {
  const file = './google-services.json';
  if (fs.existsSync(path.join(__dirname, file))) config.android = { ...config.android, googleServicesFile: file };
  else console.warn('google-services.json is missing: this build will not receive phone notifications.');
  return config;
};
