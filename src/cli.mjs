#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import { importScore, scoreToExchange, exchangeToScore, exportGp7 } from './adapter.mjs';

const [command, source, destination] = process.argv.slice(2);

async function readInput(path) {
  if (path !== '-') return readFile(path);
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks);
}

async function writeOutput(path, data) {
  if (path !== '-') return writeFile(path, data);
  await new Promise((resolve, reject) => {
    process.stdout.write(data, error => error ? reject(error) : resolve());
  });
}

async function main() {
  if (!['import', 'export', 'check'].includes(command) || !source || (command !== 'check' && !destination)) {
    throw new Error('Usage: node src/cli.mjs import input.gp output.json | export input.json output.gp | check input.gp (use - for stdin/stdout)');
  }
  if (command === 'import') {
    const score = importScore(await readInput(source));
    exportGp7(score); // reject loss before handing data to the next stage
    await writeOutput(destination, JSON.stringify(scoreToExchange(score), null, 2) + '\n');
  } else if (command === 'export') {
    const exchange = JSON.parse((await readInput(source)).toString('utf8'));
    await writeOutput(destination, exportGp7(exchangeToScore(exchange)));
  } else {
    const score = importScore(await readInput(source));
    exportGp7(score);
    process.stdout.write(JSON.stringify(scoreToExchange(score).summary, null, 2) + '\n');
  }
}

main().catch(error => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
