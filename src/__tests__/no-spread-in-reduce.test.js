const plugin = require('../../index.js');
const rule = /** @type {import('eslint').Rule.RuleModule} */ (
	/** @type {unknown} */ (plugin.rules['no-spread-in-reduce'])
);
const test = require('node:test');

const eslintPackageName = process.env.ESLINT_PACKAGE ?? 'eslint';
const {Linter, RuleTester} = require(eslintPackageName);
const eslintMajor = Number(Linter.version.split('.')[0]);

/**
 * @param {TemplateStringsArray} strings
 * @param {...unknown} values
 * @returns {string}
 */
function outdent(strings, ...values) {
	let source = strings[0] ?? '';
	for (const [index, value] of values.entries()) {
		source += String(value) + (strings[index + 1] ?? '');
	}

	const lines = source
		.replace(/^\n/, '')
		.replace(/\n\s*$/, '')
		.split('\n');
	const indentation = Math.min(
		...lines
			.filter((line) => line.trim())
			.map((line) => line.match(/^\s*/)?.[0].length ?? 0)
	);

	return lines.map((line) => line.slice(indentation)).join('\n');
}

const parserOptions = {
	babelOptions: {
		babelrc: false,
		configFile: false,
		parserOpts: {
			plugins: ['typescript'],
		},
	},
	requireConfigFile: false,
};

async function createRuleTester() {
	if (eslintMajor >= 9) {
		const babelParser = await import('@babel/eslint-parser');

		return new RuleTester({
			languageOptions: {
				ecmaVersion: 2022,
				parser: babelParser.default,
				parserOptions,
				sourceType: 'script',
			},
		});
	}

	return new RuleTester({
		parser: require.resolve('@babel/eslint-parser'),
		parserOptions: {
			...parserOptions,
			ecmaVersion: 2022,
			sourceType: 'script',
		},
	});
}

test('no-spread-in-reduce', async () => {
	const ruleTester = await createRuleTester();

	ruleTester.run('no-spread-in-reduce', rule, {
		valid: [
			// Prefer .map
			`const out = digits.map(n => n * 2);`,

			// new Set/Map wrapper that does NOT spread the accumulator – fine
			`groups.reduce((acc, g) => new Set([...someOther, g]), new Set());`,

			// Non-Set/Map constructor is out of scope – not flagged (documented limitation)
			`items.reduce((acc, n) => new Bag([...acc, n]), new Bag());`,

			// Computed member access (arr['reduce']) is not analyzed (documented limitation)
			`digits['reduce']((acc, n) => [...acc, n], []);`,

			// Callback passed by reference cannot be analyzed (documented limitation)
			`digits.reduce(accumulate, []);`,

			// Non-reduce method whose first param is coincidentally named "acc"
			`digits.map((acc) => ({ ...acc, x: 1 }));`,

			// Mutating accumulator is fine
			`digits.reduce((acc, n) => { acc.push(n * 2); return acc; }, []);`,

			// Using .concat instead of spread is fine
			`digits.reduce(function (acc, n) { return acc.concat(n * 2); }, []);`,

			// Spread exists, but not at the top-level return value
			outdent`
					digits.reduce((acc, n) => {
						const next = [...acc, n * 2];
						return acc; // returned value has NO spread
					}, []);
				`,

			// Generic + TypeScript syntax
			outdent`
					const doubled = nums.reduce<number[]>((acc, n) => {
						acc.push(n * 2);
						return acc;
					}, []);
				`,

			// Nested spread only (top level is not an ArrayExpression)
			outdent`
					numbers.reduce((acc, n) => {
						return [acc, ...[n * 2]];
					}, []);
				`,

			// Spread is not the accumulator – fine.
			`digits.reduce((acc, n) => [...someOtherArray, n]);`,

			// Accumulator param is *not* an Identifier (array pattern) – rule ignores.
			outdent`
					digits.reduce(([list, sum], n) => {
						return [...list, n]; // ignored: first param isn't plain identifier
					}, [[], 0]);
				`,

			// Spread happens inside a *nested* function, not the reduce callback itself.
			outdent`
					digits.reduce((acc, n) => {
						const helper = () => [...acc, n]; // rule must not dive into nested fn
						return acc;
					}, []);
				`,

			// Top-level return wraps the spread one level deeper.
			`digits.reduce((acc, n) => [[...acc], n]);`,
			`people.reduce((acc, p) => ({ ...defaults, [p.id]: p }), {});`,

			// Sequence expression returns only its final expression.
			`digits.reduce((acc, n) => ([...acc, n], acc), []);`,

			// A shadowed identifier named "acc" is not the reducer accumulator.
			outdent`
					digits.reduce((acc, n) => {
						{
							const acc = someOtherArray;
							return [...acc, n];
						}
					}, []);
				`,

			// 2. First parameter is a pattern, not a plain identifier ⇒ rule ignores
			outdent`
					people.reduce(({ map }, p) => {
						return { ...map, [p.id]: p }; // ignored because param isn't an Identifier
					}, { map: {} });
				`,

			// 3. Acc-spread lives only inside a nested helper function
			outdent`
					people.reduce((acc, p) => {
						const merge = () => ({ ...acc, [p.id]: p });
						return acc; // callback's own return is safe
					}, {});
				`,

			// 4. Object with acc-spread is nested in an outer array
			`people.reduce((acc, p) => [ { ...acc, [p.id]: p } ], {});`,

			// 5. Acc-spread buried in a property value of the returned object
			outdent`
					people.reduce((acc, p) => ({
						merged: { ...acc, [p.id]: p }, // top-level object itself has no spread
					}), {});
				`,
		],

		invalid: [
			{
				// Implicit return, arrow fn
				code: `digits.reduce((acc, n) => [...acc, n * 2]);`,
				errors: [{messageId: 'noSpreadInReduce'}],
			},
			{
				// Block body with explicit return
				code: outdent`
						digits.reduce((acc, n) => {
							return [...acc, n * 2];
						});
					`,
				errors: [{messageId: 'noSpreadInReduce'}],
			},
			{
				// Classic FunctionExpression
				code: `digits.reduce(function (acc, n) { return [...acc, n]; });`,
				errors: [{messageId: 'noSpreadInReduce'}],
			},
			{
				// Parenthesised implicit return
				code: `digits.reduce((acc, n) => ([...acc, n]));`,
				errors: [{messageId: 'noSpreadInReduce'}],
			},
			{
				code: outdent`
						digits.reduce(function (acc, n) {
							if (n % 2 === 0) {
								return [...acc, n * 2];
							}
							return acc;
						});
					`,
				errors: [{messageId: 'noSpreadInReduce'}],
			},
			{
				code: outdent`
						digits.reduce(function (acc, n) {
							return n % 2 === 0 ? [...acc, n * 2] : acc;
						});
					`,
				errors: [{messageId: 'noSpreadInReduce'}],
			},
			{
				// Conditional (ternary) with accumulator spread branch.
				code: `digits.reduce((acc, n) => n % 2 ? [...acc, n] : acc);`,
				errors: [{messageId: 'noSpreadInReduce'}],
			},
			{
				// Logical && short-circuit returning the spread array.
				code: outdent`
						digits.reduce((acc, n) => {
							return (n > 0 && [...acc, n]);
						});
					`,
				errors: [{messageId: 'noSpreadInReduce'}],
			},
			{
				// Sequence expression; last sub-expr is the offending array.
				code: outdent`
						digits.reduce((acc, n) => (
							sideEffect(n),
							[...acc, n] // should be flagged
						));
					`,
				errors: [{messageId: 'noSpreadInReduce'}],
			},
			{
				// FunctionExpression with multiple return paths in an if/else ladder.
				code: outdent`
						digits.reduce(function (acc, n) {
							if (n < 0) return acc;
							else if (n === 0) return [...acc, 0]; // flagged
							return [...acc, n]; // flagged
						}, []);
					`,
				errors: [
					{messageId: 'noSpreadInReduce'},
					{messageId: 'noSpreadInReduce'},
				],
			},
			{
				// Different accumulator identifier name – still flagged, message adapts.
				code: outdent`
						digits.reduce((array, n) => [...array, n], []);
					`,
				errors: [{messageId: 'noSpreadInReduce'}],
			},
			{
				code: `digits.reduce((acc, n) => [n, ...acc]);`,
				errors: [{messageId: 'noSpreadInReduce'}],
			},
			{
				code: `digits.reduce((acc, n) => [n, ...acc, n]);`,
				errors: [{messageId: 'noSpreadInReduce'}],
			},
			{
				code: outdent`
						people.reduce((acc, person) => {
							return { [person.lastName]: person, ...acc, [person.id]: person };
						}, {});
					`,
				errors: [{messageId: 'noSpreadInReduce'}],
			},
			{
				// 1. Simple implicit-return object literal
				code: `people.reduce((acc, p) => ({ ...acc, [p.id]: p }), {});`,
				errors: [{messageId: 'noSpreadInReduce'}],
			},
			{
				// 2. Acc-spread not in first position
				code: outdent`
						people.reduce((acc, p) => {
							return { [p.id]: p, ...acc }; // still O(n²)
						}, {});
					`,
				errors: [{messageId: 'noSpreadInReduce'}],
			},
			{
				// 3. Ternary conditional
				code: outdent`
						people.reduce((acc, p) =>
							p.active ? { ...acc, [p.id]: p } : acc,
						{});
					`,
				errors: [{messageId: 'noSpreadInReduce'}],
			},
			{
				// 4. Logical || returning the object
				code: outdent`
						people.reduce((acc, p) => (
							p == null || { ...acc, [p.id]: p }
						), {});
					`,
				errors: [{messageId: 'noSpreadInReduce'}],
			},
			{
				// 5. Multiple return paths inside branches (two errors)
				code: outdent`
						people.reduce(function (acc, p) {
							if (p.skip) return acc;
							if (p.flag) return { ...acc, [p.id]: p };
							return { ...acc, [p.id]: { ...p, flag: true } };
						}, {});
					`,
				errors: [
					{messageId: 'noSpreadInReduce'},
					{messageId: 'noSpreadInReduce'},
				],
			},
			{
				// reduceRight — array spread, implicit return
				code: `digits.reduceRight((acc, n) => [...acc, n], []);`,
				errors: [{messageId: 'noSpreadInReduce'}],
			},
			{
				// reduceRight — object spread, implicit return
				code: `people.reduceRight((acc, p) => ({ ...acc, [p.id]: p }), {});`,
				errors: [{messageId: 'noSpreadInReduce'}],
			},
			{
				// reduceRight — block body, explicit return
				code: `digits.reduceRight(function (acc, n) { return [...acc, n]; }, []);`,
				errors: [{messageId: 'noSpreadInReduce'}],
			},
			{
				// new Set wrapper around an array spread of the accumulator
				code: `groups.reduce((allErrors, groupErrors) => new Set([...allErrors, ...groupErrors]), new Set());`,
				errors: [{messageId: 'noSpreadInReduce'}],
			},
			{
				// new Map wrapper around an array spread of the accumulator
				code: `entries.reduce((acc, [k, v]) => new Map([...acc, [k, v]]), new Map());`,
				errors: [{messageId: 'noSpreadInReduce'}],
			},
			{
				// reduceRight + new Set combined
				code: `groups.reduceRight((acc, g) => new Set([...acc, ...g]), new Set());`,
				errors: [{messageId: 'noSpreadInReduce'}],
			},
			{
				// Object spread with a TypeScript generic (parity with the array-generic valid test)
				code: `nums.reduce<Record<string, number>>((acc, n) => ({ ...acc, [n]: n }), {});`,
				errors: [{messageId: 'noSpreadInReduce'}],
			},
			{
				// TypeScript `as` wrapper around the returned expression.
				code: `nums.reduce((acc, n) => ([...acc, n] as number[]), []);`,
				errors: [{messageId: 'noSpreadInReduce'}],
			},
			{
				// TypeScript `satisfies` wrapper around the returned expression.
				code: `nums.reduce((acc, n) => ([...acc, n] satisfies number[]), []);`,
				errors: [{messageId: 'noSpreadInReduce'}],
			},
			{
				// TypeScript non-null wrapper around the returned expression.
				code: `nums.reduce((acc, n) => ([...acc, n]!), []);`,
				errors: [{messageId: 'noSpreadInReduce'}],
			},
			{
				// TypeScript type assertion wrapper around the returned expression.
				code: `nums.reduce((acc, n) => (<number[]>[...acc, n]), []);`,
				errors: [{messageId: 'noSpreadInReduce'}],
			},
			{
				// Nested reduce — only the inner callback spreads its accumulator (exactly one error)
				code: `outer.reduce((acc, x) => inner.reduce((acc2, y) => [...acc2, y], acc), []);`,
				errors: [{messageId: 'noSpreadInReduce'}],
			},
		],
	});
});
