import { readFile, writeFile } from 'node:fs/promises';
import { analyzeTransactions } from '../src/analysis.mjs';
import { exportResults, parseTransactions } from '../src/csv.mjs';

const source = new URL('../transactions.csv', import.meta.url);
const output = new URL('../results.csv', import.meta.url);
const data = analyzeTransactions(parseTransactions(await readFile(source, 'utf8')));
await writeFile(output, exportResults(data.transactions), 'utf8');
console.log(`results.csv: ${data.transactions.length} операций.`);
