// Minimal store-only (no compression) ZIP writer + CRC32.
// PNG/JPEG are already compressed, so "store" is the right method.
// Pure: takes [{ name, bytes: Uint8Array }] and returns a Uint8Array of the .zip.
// Attaches to window.RedooZip in the content script; module.exports for the Node test.
(() => {
  if (typeof window !== 'undefined' && window.RedooZip) return;

  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  const enc = (s) => new TextEncoder().encode(s);
  const DOS_TIME = 0;
  const DOS_DATE = 0x21; // 1980-01-01

  function buildZip(files) {
    const body = [];        // local headers + names + data, in order
    const central = [];     // central directory records
    let offset = 0;

    for (const file of files) {
      const nameBytes = enc(file.name);
      const data = file.bytes;
      const crc = crc32(data);
      const size = data.length;

      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); // local file header signature
      lh.setUint16(4, 20, true);         // version needed to extract
      lh.setUint16(6, 0, true);          // general purpose flags
      lh.setUint16(8, 0, true);          // compression method: 0 = store
      lh.setUint16(10, DOS_TIME, true);
      lh.setUint16(12, DOS_DATE, true);
      lh.setUint32(14, crc, true);
      lh.setUint32(18, size, true);      // compressed size
      lh.setUint32(22, size, true);      // uncompressed size
      lh.setUint16(26, nameBytes.length, true);
      lh.setUint16(28, 0, true);         // extra field length
      const lhBytes = new Uint8Array(lh.buffer);
      body.push(lhBytes, nameBytes, data);

      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); // central directory signature
      ch.setUint16(4, 20, true);         // version made by
      ch.setUint16(6, 20, true);         // version needed
      ch.setUint16(8, 0, true);          // flags
      ch.setUint16(10, 0, true);         // method
      ch.setUint16(12, DOS_TIME, true);
      ch.setUint16(14, DOS_DATE, true);
      ch.setUint32(16, crc, true);
      ch.setUint32(20, size, true);
      ch.setUint32(24, size, true);
      ch.setUint16(28, nameBytes.length, true);
      ch.setUint16(30, 0, true);         // extra len
      ch.setUint16(32, 0, true);         // comment len
      ch.setUint16(34, 0, true);         // disk number start
      ch.setUint16(36, 0, true);         // internal attrs
      ch.setUint32(38, 0, true);         // external attrs
      ch.setUint32(42, offset, true);    // relative offset of local header
      central.push(new Uint8Array(ch.buffer), nameBytes);

      offset += lhBytes.length + nameBytes.length + data.length;
    }

    const centralStart = offset;
    let centralSize = 0;
    for (const c of central) centralSize += c.length;

    const eo = new DataView(new ArrayBuffer(22));
    eo.setUint32(0, 0x06054b50, true);   // end of central directory signature
    eo.setUint16(4, 0, true);            // disk number
    eo.setUint16(6, 0, true);            // disk with central dir
    eo.setUint16(8, files.length, true); // entries on this disk
    eo.setUint16(10, files.length, true);// total entries
    eo.setUint32(12, centralSize, true);
    eo.setUint32(16, centralStart, true);
    eo.setUint16(20, 0, true);           // comment length

    const parts = [...body, ...central, new Uint8Array(eo.buffer)];
    let total = 0;
    for (const p of parts) total += p.length;
    const out = new Uint8Array(total);
    let pos = 0;
    for (const p of parts) { out.set(p, pos); pos += p.length; }
    return out;
  }

  const api = { buildZip, crc32 };
  if (typeof window !== 'undefined') window.RedooZip = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
