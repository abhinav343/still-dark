// Writes a ZIP file with no compression, so the page can hand over a folder as one download.

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let bit = 0; bit < 8; bit += 1) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  return c >>> 0;
});

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** A run of little-endian numbers, each as [value, size in bytes]. */
function numbers(...fields) {
  const view = new DataView(new ArrayBuffer(fields.reduce((sum, [, size]) => sum + size, 0)));
  let at = 0;
  for (const [value, size] of fields) {
    if (size === 2) view.setUint16(at, value, true); else view.setUint32(at, value, true);
    at += size;
  }
  return new Uint8Array(view.buffer);
}

/** `files` are { path, bytes }. Returns the parts of the ZIP file, for a Blob. */
export function zipParts(files, date = new Date()) {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const parts = [];
  const directory = [];
  let offset = 0;
  const add = (...chunks) => { for (const chunk of chunks) { parts.push(chunk); offset += chunk.length; } };
  for (const { path, bytes } of files) {
    const name = new TextEncoder().encode(path);
    // Version 2.0, names in UTF-8, stored as they are.
    const shared = [[20, 2], [0x0800, 2], [0, 2], [time, 2], [day, 2], [crc32(bytes), 4], [bytes.length, 4], [bytes.length, 4], [name.length, 2], [0, 2]];
    directory.push(numbers([0x02014b50, 4], [20, 2], ...shared, [0, 2], [0, 2], [0, 2], [0, 4], [offset, 4]), name);
    add(numbers([0x04034b50, 4], ...shared), name, bytes);
  }
  const start = offset;
  add(...directory);
  add(numbers([0x06054b50, 4], [0, 2], [0, 2], [files.length, 2], [files.length, 2], [offset - start, 4], [start, 4], [0, 2]));
  return parts;
}
