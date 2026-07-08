#!/usr/bin/env node

const rule = require('../src/no-spread-in-reduce.js');

const eslintPackageName = process.env.ESLINT_PACKAGE ?? 'eslint';
const {Linter} = require(eslintPackageName);

const DEFAULT_ITERATIONS = 25;
const EXPECTED_ERRORS = 400;
const eslintMajor = Number(Linter.version.split('.')[0]);
const RULE_NAMESPACE = 'benchmark';
const RULE_ID = 'no-spread-in-reduce';
const RULE_NAME = `${RULE_NAMESPACE}/${RULE_ID}`;

/**
 * @param {number} reduceCount
 * @returns {string}
 */
function generateSource(reduceCount) {
	const statements = [];

	for (let index = 0; index < reduceCount; index++) {
		statements.push(`
const result_${index} = values.reduce((acc, value) => {
	const helper = () => [...acc, value];
	if (value == null) return acc;
	if (value > ${index}) return [...acc, value];
	return value < 0 ? { ...acc, [value]: value } : acc;
}, []);`);
	}

	return [
		`const values = Array.from({length: 100}, (_, index) => index);`,
		...statements,
	].join('\n');
}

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
	const iterations = numberOption(options.iterations, DEFAULT_ITERATIONS);
	const source = generateSource(200);
	const linter =
		eslintMajor >= 10 ? new Linter() : new Linter({configType: 'eslintrc'});

	if (eslintMajor < 10) {
		linter.defineRule(RULE_NAME, rule);
	}

	const config =
		eslintMajor >= 10
			? {
					languageOptions: {
						ecmaVersion: 2022,
						sourceType: 'script',
					},
					plugins: {
						[RULE_NAMESPACE]: {
							rules: {
								[RULE_ID]: rule,
							},
						},
					},
					rules: {[RULE_NAME]: 'error'},
				}
			: {
					parserOptions: {
						ecmaVersion: 2022,
						sourceType: 'script',
					},
					rules: {[RULE_NAME]: 'error'},
				};

	let diagnosticCount = 0;

	for (let index = 0; index < iterations; index++) {
		const messages = linter.verify(source, config, `benchmark-${index}.js`);
		diagnosticCount += messages.length;
	}

	const expectedErrors = EXPECTED_ERRORS * iterations;

	if (diagnosticCount !== expectedErrors) {
		throw new Error(
			`Expected ${expectedErrors} diagnostics, received ${diagnosticCount}.`
		);
	}

	if (options.summary) {
		console.log(
			JSON.stringify({
				iterations,
				diagnostics: diagnosticCount,
				eslint: Linter.version,
			})
		);
	}
}

try {
	main();
} catch (error) {
	console.error(error instanceof Error ? error.message : error);
	process.exitCode = 1;
}
