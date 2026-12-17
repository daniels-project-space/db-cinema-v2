const fs = require('node:fs');

const MAX_TOKEN_FILE_BYTES = 4096;

function readScannerToken(env = process.env) {
  const file = env.CHAT_SCANNER_TOKEN_FILE || (fs.existsSync('/run/secrets/chat_scanner_token') ? '/run/secrets/chat_scanner_token' : undefined);
  const fromEnvironment = env.CHAT_SCANNER_TOKEN;
  if (file && fromEnvironment) throw Error('Scanner token configuration is ambiguous');
  if (file) {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size < 32 || stat.size > MAX_TOKEN_FILE_BYTES) throw Error('Scanner token file is invalid');
    const raw = fs.readFileSync(file, 'utf8');
    const token = raw.endsWith('\n') ? raw.slice(0, -1).replace(/\r$/, '') : raw;
    if (token.length < 32 || /[\r\n]/.test(token)) throw Error('Scanner token file is invalid');
    return token;
  }
  if (!fromEnvironment || fromEnvironment.length < 32) throw Error('Scanner token configuration is invalid');
  return fromEnvironment;
}

module.exports = { readScannerToken };
