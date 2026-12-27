// A small zip writer, so the runtime package needs no extra dependency.
const zlib = require("zlib"), { promisify } = require("util"), deflate = promisify(zlib.deflateRaw);
const TABLE = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc = b => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
module.exports = async function zip(files, write) { // files: async iterable of [name, Buffer]
  const index = []; let at = 0; const put = async b => { at += b.length; await write(b); };
  for await (const [name, data] of files) {
    const n = Buffer.from(name), small = await deflate(data), sum = crc(data), start = at, head = Buffer.alloc(26);
    [[20, 2], [0x800, 2], [8, 2], [0, 2], [0x21, 2], [sum, 4], [small.length, 4], [data.length, 4], [n.length, 2], [0, 2]].reduce((o, [v, w]) => w === 2 ? head.writeUInt16LE(v, o) : head.writeUInt32LE(v, o), 0);
    await put(Buffer.concat([Buffer.from("PK\x03\x04"), head, n])); await put(small);
    const tail = Buffer.alloc(14); tail.writeUInt32LE(start, 10); index.push(Buffer.concat([Buffer.from("PK\x01\x02\x14\x00", "latin1"), head, tail, n]));
  }
  const start = at; for (const b of index) await put(b); const size = at - start, end = Buffer.alloc(22); end.write("PK\x05\x06", "latin1"); end.writeUInt16LE(index.length, 8); end.writeUInt16LE(index.length, 10); end.writeUInt32LE(size, 12); end.writeUInt32LE(start, 16); await put(end);
};
