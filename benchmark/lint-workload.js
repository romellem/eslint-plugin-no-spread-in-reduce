#!/usr/bin/env node

const rule = require('../src/no-spread-in-reduce.js');

const eslintPackageName = process.env.ESLINT_PACKAGE ?? 'eslint';
const {Linter} = require(eslintPackageName);

const DEFAULT_ITERATIONS = 25;
const eslintMajor = Number(Linter.version.split('.')[0]);
const RULE_NAMESPACE = 'benchmark';
const RULE_ID = 'no-spread-in-reduce';
const RULE_NAME = `${RULE_NAMESPACE}/${RULE_ID}`;

/**
 * @typedef {{
 *   description: string;
 *   source: string;
 *   expectedErrors: number;
 * }} Workload
 */

/**
 * @param {string} name
 * @param {number} count
 * @returns {string}
 */
function generateNoReduce(name, count) {
	const statements = [];

	for (let index = 0; index < count; index++) {
		statements.push(
			`const ${name}_${index} = values.map((value) => value + ${index}).filter(Boolean);`
		);
	}

	return [
		`const values = Array.from({length: 100}, (_, index) => index);`,
		...statements,
	].join('\n');
}

/**
 * @param {string} name
 * @param {number} reduceCount
 * @returns {string}
 */
function generateSafeImplicitReduce(name, reduceCount) {
	const statements = [];

	for (let index = 0; index < reduceCount; index++) {
		statements.push(
			`const ${name}_${index} = values.reduce((acc, value) => acc + value + ${index}, 0);`
		);
	}

	return [
		`const values = Array.from({length: 100}, (_, index) => index);`,
		...statements,
	].join('\n');
}

/**
 * @param {string} name
 * @param {number} reduceCount
 * @param {number} branchCount
 * @returns {string}
 */
function generateSafeBlockReduce(name, reduceCount, branchCount) {
	const statements = [];

	for (let reduceIndex = 0; reduceIndex < reduceCount; reduceIndex++) {
		const branches = [];

		for (let branchIndex = 0; branchIndex < branchCount; branchIndex++) {
			branches.push(
				`if (value === ${branchIndex}) return acc + value + ${reduceIndex};`
			);
		}

		statements.push(`
const ${name}_${reduceIndex} = values.reduce((acc, value) => {
	const helper = () => [...acc, value];
	${branches.join('\n\t')}
	return acc + value;
}, 0);`);
	}

	return [
		`const values = Array.from({length: 100}, (_, index) => index);`,
		...statements,
	].join('\n');
}

/**
 * @param {string} name
 * @param {number} reduceCount
 * @param {number} branchCount
 * @returns {string}
 */
function generateInvalidBlockReduce(name, reduceCount, branchCount) {
	const statements = [];

	for (let reduceIndex = 0; reduceIndex < reduceCount; reduceIndex++) {
		const branches = [];

		for (let branchIndex = 0; branchIndex < branchCount; branchIndex++) {
			branches.push(
				`if (value === ${branchIndex}) return [...acc, value + ${branchIndex}];`
			);
		}

		statements.push(`
const ${name}_${reduceIndex} = values.reduce((acc, value) => {
	${branches.join('\n\t')}
	return [...acc, value + ${reduceIndex}];
}, []);`);
	}

	return [
		`const values = Array.from({length: 100}, (_, index) => index);`,
		...statements,
	].join('\n');
}

/**
 * @param {string} name
 * @param {number} reduceCount
 * @returns {string}
 */
function generateExpressionReduce(name, reduceCount) {
	const statements = [];

	for (let index = 0; index < reduceCount; index++) {
		statements.push(`
const ${name}_${index} = values.reduce((acc, value) =>
	value == null
		? acc
		: value > ${index}
			? [...acc, value]
			: value < 0 || { ...acc, [value]: value },
[]);`);
	}

	return [
		`const values = Array.from({length: 100}, (_, index) => index);`,
		...statements,
	].join('\n');
}

/** @type {Record<string, Workload>} */
const workloads = {
	'no-reduce': {
		description:
			'Many non-reduce calls; measures CallExpression visitor overhead.',
		source: generateNoReduce('mapped', 600),
		expectedErrors: 0,
	},
	'safe-implicit': {
		description:
			'Many reduce calls with expression bodies that do not return spreads.',
		source: generateSafeImplicitReduce('summed', 400),
		expectedErrors: 0,
	},
	'safe-block': {
		description:
			'Many block-body reduce callbacks with return statements and nested helpers.',
		source: generateSafeBlockReduce('totaled', 160, 8),
		expectedErrors: 0,
	},
	'invalid-block': {
		description:
			'Many block-body reduce callbacks with multiple reported returns.',
		source: generateInvalidBlockReduce('collected', 120, 4),
		expectedErrors: 600,
	},
	expressions: {
		description:
			'Conditional/logical returned expressions with array and object reports.',
		source: generateExpressionReduce('merged', 220),
		expectedErrors: 440,
	},
};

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

function listWorkloads() {
	for (const [name, workload] of Object.entries(workloads)) {
		console.log(`${name}\t${workload.description}`);
	}
}

function main() {
	const options = parseArgs(process.argv.slice(2));

	if (options.list) {
		listWorkloads();
		return;
	}

	const workloadName = String(options.case ?? '');
	const workload = workloads[workloadName];

	if (!workload) {
		throw new Error(
			`Unknown benchmark case "${workloadName}". Run with --list to see available cases.`
		);
	}

	const iterations = numberOption(options.iterations, DEFAULT_ITERATIONS);
	const ruleMode = String(options.rule ?? 'on');

	if (ruleMode !== 'on' && ruleMode !== 'off') {
		throw new Error('--rule must be "on" or "off".');
	}

	const linter =
		eslintMajor >= 10 ? new Linter() : new Linter({configType: 'eslintrc'});

	if (ruleMode === 'on' && eslintMajor < 10) {
		linter.defineRule(RULE_NAME, rule);
	}

	const config =
		eslintMajor >= 10
			? {
					languageOptions: {
						ecmaVersion: 2022,
						sourceType: 'script',
					},
					plugins:
						ruleMode === 'on'
							? {
									[RULE_NAMESPACE]: {
										rules: {
											[RULE_ID]: rule,
										},
									},
								}
							: {},
					rules: ruleMode === 'on' ? {[RULE_NAME]: 'error'} : {},
				}
			: {
					parserOptions: {
						ecmaVersion: 2022,
						sourceType: 'script',
					},
					rules: ruleMode === 'on' ? {[RULE_NAME]: 'error'} : {},
				};

	let diagnosticCount = 0;

	for (let index = 0; index < iterations; index++) {
		const messages = linter.verify(
			workload.source,
			config,
			`${workloadName}-${index}.js`
		);
		diagnosticCount += messages.length;
	}

	const expectedErrors =
		ruleMode === 'on' ? workload.expectedErrors * iterations : 0;

	if (diagnosticCount !== expectedErrors) {
		throw new Error(
			`Expected ${expectedErrors} diagnostics, received ${diagnosticCount}.`
		);
	}

	if (options.summary) {
		console.log(
			JSON.stringify({
				workload: workloadName,
				rule: ruleMode,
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
