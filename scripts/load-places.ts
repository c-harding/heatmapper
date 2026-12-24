#!/usr/bin/env node

import fs from 'node:fs/promises';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';

process.chdir(path.join(import.meta.dirname, '..'));

const HELP = `Fetch the towns that cluster names are suggested from, into server/data/places.tsv.

Usage: yarn load-places [--if-missing]

The towns are GeoNames' places of 1,000 people or more, less the parts of cities, cut down to
name, latitude, longitude and population. If GeoNames cannot be reached, a copy fetched before is
kept and used.

Options:
  --if-missing  fetch only if there is no copy yet
  -h, --help    show this
`;

const SOURCE = 'https://download.geonames.org/export/dump/cities1000.zip';
const ENTRY = 'cities1000.txt';
const OUTPUT = path.join('server', 'data', 'places.tsv');

const FETCH_TIMEOUT = 120_000;

/** The feature code of a part of a city, named after its city's own name */
const SECTION = 'PPLX';

/** The file named `name` in a zip file, as long as it is deflated or stored. */
function unzip(zip: Buffer, name: string): Buffer {
  // The end of the central directory, which a comment of up to 64 KiB may follow
  let end = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 0xffff); i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end === -1) throw new Error('Not a zip file');

  const count = zip.readUInt16LE(end + 10);
  let offset = zip.readUInt32LE(end + 16);
  for (let i = 0; i < count; i++) {
    if (zip.readUInt32LE(offset) !== 0x02014b50) throw new Error('A broken zip file');
    const method = zip.readUInt16LE(offset + 10);
    const size = zip.readUInt32LE(offset + 20);
    const nameLength = zip.readUInt16LE(offset + 28);
    const extraLength = zip.readUInt16LE(offset + 30);
    const commentLength = zip.readUInt16LE(offset + 32);
    const local = zip.readUInt32LE(offset + 42);
    if (zip.toString('utf8', offset + 46, offset + 46 + nameLength) === name) {
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const data = zip.subarray(start, start + size);
      if (method === 0) return data;
      if (method === 8) return inflateRawSync(data);
      throw new Error(`${name} is compressed in a way this cannot read`);
    }
    offset += 46 + nameLength + extraLength + commentLength;
  }
  throw new Error(`No ${name} in the zip file`);
}

/** GeoNames' rows, cut down to name, latitude, longitude and population */
function trim(text: string): string {
  const rows: string[] = [];
  for (const line of text.split('\n')) {
    const fields = line.split('\t');
    if (fields.length < 15 || fields[7] === SECTION) continue;
    const lat = Number(fields[4]);
    const lng = Number(fields[5]);
    if (!fields[1] || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    rows.push([fields[1], lat.toFixed(4), lng.toFixed(4), Number(fields[14]) || 0].join('\t'));
  }
  return rows.join('\n') + '\n';
}

async function main(args: string[]) {
  if (args.includes('-h') || args.includes('--help')) {
    process.stdout.write(HELP);
    return;
  }
  const unknown = args.filter((arg) => arg !== '--if-missing');
  if (unknown.length) throw new Error(`Unknown option ${unknown[0]}`);

  const existing = await fs.stat(OUTPUT).catch(() => undefined);
  if (existing && args.includes('--if-missing')) return;

  let text: string;
  try {
    const response = await fetch(SOURCE, { signal: AbortSignal.timeout(FETCH_TIMEOUT) });
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
    text = trim(unzip(Buffer.from(await response.arrayBuffer()), ENTRY).toString('utf8'));
  } catch (cause) {
    if (!existing) throw cause;
    const date = existing.mtime.toISOString().slice(0, 10);
    console.warn(`Could not fetch ${SOURCE} (${String(cause)}), so the copy from ${date} stays.`);
    return;
  }

  await fs.mkdir(path.dirname(OUTPUT), { recursive: true });
  // Written whole before it replaces the old one, so a failure leaves that in place
  await fs.writeFile(`${OUTPUT}.part`, text);
  await fs.rename(`${OUTPUT}.part`, OUTPUT);
  console.log(`Wrote ${text.split('\n').length - 1} places to ${OUTPUT}.`);
}

main(process.argv.slice(2)).catch((cause: unknown) => {
  console.error(cause instanceof Error ? cause.message : cause);
  process.exit(1);
});
