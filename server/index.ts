import { createApp } from './app.ts';
import { configuration } from './config.ts';

process.umask(0o077);
const config = configuration();
const { app, store } = createApp(config);
const server = app.listen(config.port, config.host, () => {
  console.log('MILDINCIDENT ' + (config.fixture ? 'fixture workspace' : 'Studio') + ' listening on port ' + config.port);
});
server.requestTimeout = 240_000;
server.headersTimeout = 20_000;
function close() {
  server.close(() => { store.db.close(); });
}
process.once('SIGTERM', close);
process.once('SIGINT', close);
