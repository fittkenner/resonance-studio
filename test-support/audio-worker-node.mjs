import {parentPort} from 'node:worker_threads';
// Execute the actual browser worker with a minimal worker_threads bridge.
globalThis.self={postMessage:(message,transfer)=>parentPort.postMessage(message,transfer)};
await import('../studio/audio-worker.mjs');
parentPort.on('message',data=>self.onmessage({data}));
