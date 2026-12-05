// Dev launcher: run the Nest CLI in watch mode from apps/server with the current Node binary
// (so native modules like better-sqlite3 match the Node version that built them).
const path = require('path');
process.chdir(path.join(__dirname, '..'));
process.argv = [process.argv[0], 'nest', 'start', '--watch'];
require('@nestjs/cli/bin/nest.js');
