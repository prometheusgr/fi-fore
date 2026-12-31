import zlib from "node:zlib";
import { once } from "node:events";

// A minimal streaming zip writer on node:zlib, so the .xlsx export adds no dependency (#1302).
export type ZipSink = (chunk: Buffer) => Promise<void>;

const LOCAL_HEADER = 0x04034b50;
const DATA_DESCRIPTOR = 0x08074b50;
const CENTRAL_HEADER = 0x02014b50;
const END_OF_CENTRAL_DIRECTORY = 0x06054b50;
// Bit 3: sizes and CRC follow the data, so an entry streams; bit 11: names are UTF-8.
const FLAGS = 0x0808;
const DEFLATE = 8;
const VERSION_NEEDED = 20;
// 1980-01-01 00:00, the DOS epoch: a fixed stamp, so the file carries no local time.
const DOS_TIME = 0;
const DOS_DATE = (1 << 5) | 1;
// No ZIP64: a household export stays far below these.
const MAX_ZIP32 = 0xffffffff;
const MAX_ENTRIES = 0xffff;

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: Buffer, previous: number): number {
  let crc = ~previous;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return ~crc >>> 0;
}

interface EntryRecord {
  name: Buffer;
  crc: number;
  compressedSize: number;
  size: number;
  offset: number;
}

interface DeflatedSizes {
  crc: number;
  size: number;
  compressedSize: number;
}

function localHeader(name: Buffer): Buffer {
  const header = Buffer.alloc(30);
  header.writeUInt32LE(LOCAL_HEADER, 0);
  header.writeUInt16LE(VERSION_NEEDED, 4);
  header.writeUInt16LE(FLAGS, 6);
  header.writeUInt16LE(DEFLATE, 8);
  header.writeUInt16LE(DOS_TIME, 10);
  header.writeUInt16LE(DOS_DATE, 12);
  header.writeUInt16LE(name.length, 26);
  return Buffer.concat([header, name]);
}

function dataDescriptor({ crc, compressedSize, size }: DeflatedSizes): Buffer {
  const descriptor = Buffer.alloc(16);
  descriptor.writeUInt32LE(DATA_DESCRIPTOR, 0);
  descriptor.writeUInt32LE(crc, 4);
  descriptor.writeUInt32LE(compressedSize, 8);
  descriptor.writeUInt32LE(size, 12);
  return descriptor;
}

function centralHeader(entry: EntryRecord): Buffer {
  const header = Buffer.alloc(46);
  header.writeUInt32LE(CENTRAL_HEADER, 0);
  header.writeUInt16LE(VERSION_NEEDED, 4);
  header.writeUInt16LE(VERSION_NEEDED, 6);
  header.writeUInt16LE(FLAGS, 8);
  header.writeUInt16LE(DEFLATE, 10);
  header.writeUInt16LE(DOS_TIME, 12);
  header.writeUInt16LE(DOS_DATE, 14);
  header.writeUInt32LE(entry.crc, 16);
  header.writeUInt32LE(entry.compressedSize, 20);
  header.writeUInt32LE(entry.size, 24);
  header.writeUInt16LE(entry.name.length, 28);
  header.writeUInt32LE(entry.offset, 42);
  return Buffer.concat([header, entry.name]);
}

function endOfCentralDirectory(count: number, size: number, offset: number): Buffer {
  const end = Buffer.alloc(22);
  end.writeUInt32LE(END_OF_CENTRAL_DIRECTORY, 0);
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(offset, 16);
  return end;
}

function assertZip32(value: number): void {
  if (value > MAX_ZIP32) throw new Error("Export is too large for a zip file.");
}

async function deflateInto(parts: Iterable<string>, emit: ZipSink): Promise<DeflatedSizes> {
  const deflate = zlib.createDeflateRaw();
  const sizes: DeflatedSizes = { crc: 0, size: 0, compressedSize: 0 };
  const drained = (async () => {
    for await (const chunk of deflate as AsyncIterable<Buffer>) {
      sizes.compressedSize += chunk.length;
      await emit(chunk);
    }
  })();
  try {
    for (const text of parts) {
      const bytes = Buffer.from(text, "utf8");
      sizes.crc = crc32(bytes, sizes.crc);
      sizes.size += bytes.length;
      assertZip32(sizes.size);
      if (!deflate.write(bytes)) await Promise.race([once(deflate, "drain"), drained]);
    }
    deflate.end();
  } catch (err) {
    deflate.destroy();
    await drained.catch(() => undefined);
    throw err;
  }
  await drained;
  return sizes;
}

export class ZipStream {
  private offset = 0;
  private readonly entries: EntryRecord[] = [];

  constructor(private readonly sink: ZipSink) {}

  async addEntry(name: string, parts: Iterable<string>): Promise<void> {
    if (this.entries.length >= MAX_ENTRIES) throw new Error("Too many zip entries.");
    const nameBytes = Buffer.from(name, "utf8");
    const offset = this.offset;
    await this.write(localHeader(nameBytes));
    const sizes = await deflateInto(parts, (chunk) => this.write(chunk));
    await this.write(dataDescriptor(sizes));
    this.entries.push({ name: nameBytes, offset, ...sizes });
  }

  async finish(): Promise<void> {
    const start = this.offset;
    for (const entry of this.entries) await this.write(centralHeader(entry));
    await this.write(endOfCentralDirectory(this.entries.length, this.offset - start, start));
  }

  private async write(chunk: Buffer): Promise<void> {
    this.offset += chunk.length;
    assertZip32(this.offset);
    await this.sink(chunk);
  }
}
