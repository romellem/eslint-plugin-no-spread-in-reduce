#!/usr/bin/env node

const {spawnSync} = require('node:child_process');
const path = require('node:path');

const DEFAULT_RUNS = 10;
const DEFAULT_WARMUP = 3;
const DEFAULT_ITERATIONS = 25;

/**
 * @param {string[]} argv
 * @returns {Record<string, string | boolean>}
 */
function parseArgs(argv) {
	/** @type {Record<string, string | boolean>} */
	const options = {};

	for (let index = 0; index < argv.length; index++) {
		const arg = argv[index];

		if (!arg.startsWith('--')) {
			throw new Error(`Unexpected argument: ${arg}`);
		}

		const name = arg.slice(2);
		const next = argv[index + 1];

		if (!next || next.startsWith('--')) {
			options[name] = true;
			continue;
		}

		options[name] = next;
		index++;
	}

	return options;
}

/**
 * @param {string | boolean | undefined} value
 * @param {number} fallback
 * @returns {number}
 */
function numberOption(value, fallback) {
	if (typeof value !== 'string') return fallback;

	const number = Number(value);
	if (!Number.isInteger(number) || number <= 0) {
		throw new Error(`Expected a positive integer, received: ${value}`);
	}

	return number;
}

function main() {
	const options = parseArgs(process.argv.slice(2));
	const runner = path.join('benchmark', 'lint-workload.js');
	const runs = numberOption(options.runs, DEFAULT_RUNS);
	const warmup = numberOption(options.warmup, DEFAULT_WARMUP);
	const iterations = numberOption(options.iterations, DEFAULT_ITERATIONS);
	const eslintPackage = process.env.ESLINT_PACKAGE ?? 'eslint';
	const command = `${process.execPath} ${runner} --iterations ${iterations}`;

	const args = [
		'--warmup',
		String(warmup),
		'--runs',
		String(runs),
		'--style',
		'basic',
		'--shell',
		'none',
		'--command-name',
		`${eslintPackage}:rule`,
		command,
	];

	if (typeof options['export-json'] === 'string') {
		args.push('--export-json', options['export-json']);
	}

	const result = spawnSync('hyperfine', args, {
		stdio: 'inherit',
		env: process.env,
	});

	if (result.error) throw result.error;
	process.exitCode = result.status ?? 1;
}

try {
	main();
} catch (error) {
	console.error(error instanceof Error ? error.message : error);
	process.exitCode = 1;
}
