// Reads a ZIP file as an unzip program does, from the directory at its end.
import assert from "node:assert/strict";

/** The files in a ZIP that holds them uncompressed, as { path, bytes }. */
export function unzip(zip) {
  const end = zip.length - 22;
  assert.equal(zip.readUInt32LE(end), 0x06054b50, "the end of the directory is missing");
  let at = zip.readUInt32LE(end + 16);
  return Array.from({ length: zip.readUInt16LE(end + 10) }, () => {
    assert.equal(zip.readUInt32LE(at), 0x02014b50, "a directory entry is missing");
    const nameLength = zip.readUInt16LE(at + 28), local = zip.readUInt32LE(at + 42);
    assert.equal(zip.readUInt32LE(local), 0x04034b50, "a file is not where the directory says");
    const from = local + 30 + zip.readUInt16LE(local + 26);
    const file = { path: zip.toString("utf8", at + 46, at + 46 + nameLength), bytes: zip.subarray(from, from + zip.readUInt32LE(at + 24)) };
    at += 46 + nameLength;
    return file;
  });
}
