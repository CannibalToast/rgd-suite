'use strict';

const { deflateSync } = require('zlib');

// Build the parts of an SGA that the bundled reader uses.
function buildSga(dirs, { version = 2, aliases = ['attrib'] } = {}) {
    const header = Buffer.alloc(version === 2 ? 180 : 184);
    header.write('_ARCHIVE');
    header.writeUInt32LE(version, 8);

    const files = dirs.flatMap(dir => dir.files);
    const tocOffset = 24;
    const dirOffset = tocOffset + 140 * aliases.length;
    const fileOffset = dirOffset + 12 * dirs.length;
    const itemOffset = fileOffset + (version === 2 ? 20 : 22) * files.length;
    const metadata = Buffer.alloc(itemOffset);
    [tocOffset, dirOffset, fileOffset, itemOffset].forEach((offset, i) => {
        metadata.writeUInt32LE(offset, i * 6);
    });
    [aliases.length, dirs.length, files.length, dirs.length + files.length].forEach((count, i) => {
        metadata.writeUInt16LE(count, i * 6 + 4);
    });
    aliases.forEach((alias, i) => {
        const offset = tocOffset + 140 * i;
        metadata.write(alias, offset, 64);
        metadata.writeUInt16LE(dirs.length, offset + 130);
        metadata.writeUInt16LE(files.length, offset + 134);
    });

    const names = [];
    let nameOffset = 0;
    function addName(name) {
        const start = nameOffset;
        const bytes = Buffer.from(name + '\0');
        names.push(bytes);
        nameOffset += bytes.length;
        return start;
    }

    let fileIndex = 0;
    dirs.forEach((dir, i) => {
        const offset = dirOffset + 12 * i;
        metadata.writeUInt32LE(addName(dir.name), offset);
        metadata.writeUInt16LE(fileIndex, offset + 8);
        fileIndex += dir.files.length;
        metadata.writeUInt16LE(fileIndex, offset + 10);
    });
    const chunks = [];
    let dataOffset = 0;
    const entryHeader = Buffer.alloc(version === 2 ? 264 : 260);
    const compressed = new Map();
    files.forEach(({ name, data, compress }, i) => {
        let bytes = data;
        if (compress) {
            if (!compressed.has(data)) compressed.set(data, deflateSync(data));
            bytes = compressed.get(data);
        }
        const offset = fileOffset + (version === 2 ? 20 : 22) * i;
        const fields = offset + (version === 2 ? 8 : 4);
        metadata.writeUInt32LE(addName(name), offset);
        metadata.writeUInt32LE(dataOffset + entryHeader.length, fields);
        metadata.writeUInt32LE(bytes.length, fields + 4);
        metadata.writeUInt32LE(data.length, fields + 8);
        chunks.push(entryHeader, bytes);
        dataOffset += entryHeader.length + bytes.length;
    });
    header.writeUInt32LE(metadata.length + nameOffset, 172);
    header.writeUInt32LE(header.length + metadata.length + nameOffset, 176);
    return Buffer.concat([header, metadata, ...names, ...chunks]);
}

module.exports = { buildSga };
