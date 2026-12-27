// Runs the addon as a normal server: `npm start`.
import { createServer } from 'node:http';
import { createApp } from './app.js';

const { PORT = 7000 } = process.env;

const app = await createApp(process.env).catch((error) => {
  console.error(`${error.message} Copy .env.example to .env to get started.`);
  process.exit(1);
});

createServer(app.onRequest).listen(PORT, () => {
  console.log(`Sources: ${app.sourceNames.join(', ')}`);
  if (!app.savesLists) console.log('No database is set up, so changing a list needs a new install. See README.md.');
  console.log(`Configure and install: ${app.publicUrl ?? `http://127.0.0.1:${PORT}`}/configure`);
});
