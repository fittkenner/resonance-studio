import {parentPort} from 'node:worker_threads';
globalThis.self={postMessage:value=>parentPort.postMessage(value)};
await import('../studio/transcribe-worker.mjs');
parentPort.on('message',data=>self.onmessage({data}));
