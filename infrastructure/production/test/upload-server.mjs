// Stands in for Oracle Object Storage: accepts PUT /p/token/n/ns/b/bucket/o/<name> over HTTPS and saves the file.
import { createServer } from 'node:https';
import { createWriteStream, readFileSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';

const dir = process.argv[2];
createServer({ cert: readFileSync(`${dir}/ca/upload.crt`), key: readFileSync(`${dir}/ca/upload.key`) }, async (req, res) => {
  const name = /^\/p\/token\/n\/ns\/b\/bucket\/o\/([\w.-]+)$/.exec(req.url ?? '')?.[1];
  if (req.method !== 'PUT' || !name) { res.writeHead(404).end(); return; }
  await pipeline(req, createWriteStream(`${dir}/uploaded/${name}`));
  res.writeHead(200).end();
}).listen(9443, '127.0.0.1');
