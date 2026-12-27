// Try the built app with a fake provider on this PC: node test/serve.mjs [channels]
// App http://localhost:8080 · Xtream server http://127.0.0.1:8085, login demo / demo · M3U http://127.0.0.1:8085/list.m3u
import { startProvider } from './mock-provider.mjs';

const provider = await startProvider({ port: 8085, channels: Number(process.argv[2]) || 300 });
const { createServer } = await import('../server/server.mjs');
createServer().listen(8080, '127.0.0.1', () => console.log(`App http://localhost:8080 · provider ${provider.url} (demo / demo)`));
