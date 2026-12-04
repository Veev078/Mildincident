import { configuration } from './config.ts';
import { Store } from './db.ts';

process.umask(0o077);
const config = configuration();
new Store(config.databasePath, config.fixture, config.brands).db.close();
console.log('MILDINCIDENT database is ready.');
