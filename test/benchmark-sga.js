'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { buildSga } = require('./fixtures/build-sga');
const { createDictionary } = require('../bundled/rgd-tools/dist/dictionary');
const { RgdDataType } = require('../bundled/rgd-tools/dist/types');
const { buildRgd, createEntry, createTable } = require('../bundled/rgd-tools/dist/writer');

// Run from the fix checkout: node test/benchmark-sga.js ../rgd-suite-base .
const repos = (process.argv.length > 2 ? process.argv.slice(2) : ['.']).map(dir => path.resolve(dir));
const runs = Number(process.env.RUNS ?? 100);
assert(Number.isInteger(runs) && runs > 0);
const dirCount = 120;
const filesPerDir = 20;
const fileCount = dirCount * filesPerDir;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rgd-benchmark-'));

function measure(repo, args, verify) {
    const start = performance.now();
    const result = execFileSync(process.execPath, [path.join(repo, 'cli/rgd-cli.js'), ...args], {
        encoding: 'utf8',
        maxBuffer: 8 * 1024 * 1024,
    });
    const duration = performance.now() - start;
    verify(JSON.parse(result));
    return duration;
}

try {
    const attrib = path.join(root, 'attrib');
    const convert = path.join(root, 'convert');
    const archive = path.join(root, 'attrib.sga');
    const output = path.join(root, 'output');
    const dict = createDictionary();
    const table = createTable();
    const lua = ['GameData = Inherit([[]])'];
    for (let i = 0; i < 24; i++) {
        const key = `bench_value_${i}`;
        table.entries.push(createEntry(key, RgdDataType.Float, i + 0.5, dict));
        lua.push(`GameData["${key}"] = ${i + 0.5}`);
    }
    const rgd = buildRgd(table, dict, 1);
    const dirs = Array.from({ length: dirCount }, (_, i) => {
        const name = `group_${i}`;
        for (const workspace of [attrib, convert]) fs.mkdirSync(path.join(workspace, name), { recursive: true });
        const files = Array.from({ length: filesPerDir }, (_, j) => {
            const stem = `unit_${j}`;
            fs.writeFileSync(path.join(attrib, name, stem + '.rgd'), rgd);
            fs.writeFileSync(path.join(attrib, name, stem + '.lua'), lua.join('\n') + '\n');
            fs.writeFileSync(path.join(convert, name, stem + '.rgd'), rgd);
            return { name: stem + '.rgd', data: rgd, compress: true };
        });
        return { name, files };
    });
    fs.writeFileSync(archive, buildSga(dirs));

    const workflows = [
        { args: ['extract-sga', archive, output], verify: result => assert.equal(result.extracted, fileCount) },
        { args: ['validate', attrib, '--attrib', attrib, '--format', 'json'], verify: result => assert.equal(result.summary.passed, 2 * fileCount) },
        { args: ['parity-batch', attrib, '--attrib', attrib, '--format', 'json'], verify: result => assert.equal(result.summary.passed, fileCount) },
        { args: ['batch-to-lua', convert, '--attrib', attrib], verify: result => assert.equal(result.succeeded, fileCount) },
    ];
    const trials = repos.flatMap(repo => workflows.map(workflow => ({ repo, ...workflow, samples: [] })));
    for (let i = 0; i < runs + 3; i++) {
        for (const { repo, args, verify, samples } of i % 2 === 0 ? trials : [...trials].reverse()) {
            if (args[0] === 'extract-sga') fs.rmSync(output, { recursive: true, force: true });
            const ms = measure(repo, args, verify);
            if (i >= 3) samples.push(ms);
        }
    }
    const percentile = (sorted, p) => sorted[Math.ceil(sorted.length * p) - 1].toFixed(1);
    console.log(`${runs} samples per workflow after 3 warmups; ${fileCount} files/pairs; milliseconds`);
    console.table(trials.map(({ repo, args, samples }) => {
        samples.sort((a, b) => a - b);
        return { repo, workflow: args[0], p50: percentile(samples, .5), p95: percentile(samples, .95), p99: percentile(samples, .99) };
    }));
} finally {
    fs.rmSync(root, { recursive: true, force: true });
}
