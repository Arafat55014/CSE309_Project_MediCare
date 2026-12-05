const fs = require('node:fs');
const path = require('node:path');

function loadProjectEnv() {
    const envFile = path.resolve(__dirname, '../.env');
    if (!fs.existsSync(envFile)) return;

    for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
        const match = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
        if (match && !Object.hasOwn(process.env, match[1])) {
            process.env[match[1]] = match[2].replace(/^(["'])(.*)\1$/, '$2');
        }
    }
}

module.exports = { loadProjectEnv };
