// Runs the addon on Vercel. vercel.json sends every request here.
import { createApp } from '../src/app.js';

const starting = createApp(process.env).catch((error) => {
  console.error(error.message);
  return {
    onRequest(req, res) {
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
      res.end(`${error.message}\nIn Vercel: open Environment Variables, add it, then redeploy.`);
    },
  };
});

export default async function handler(req, res) {
  const app = await starting;
  await app.onRequest(req, res);
}
