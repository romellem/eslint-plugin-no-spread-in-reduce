/**
 * @typedef {import('@typescript-eslint/utils').TSESLint.RuleModule<'noSpreadInReduce', []>} RuleModule
 * @typedef {import('@typescript-eslint/utils').TSESTree.Node} Node
 * @typedef {import('@typescript-eslint/utils').TSESTree.CallExpression} CallExpression
 * @typedef {import('@typescript-eslint/utils').TSESTree.ArrowFunctionExpression} ArrowFunctionExpression
 * @typedef {import('@typescript-eslint/utils').TSESTree.FunctionExpression} FunctionExpression
 * @typedef {import('@typescript-eslint/utils').TSESTree.ArrayExpression} ArrayExpression
 * @typedef {import('@typescript-eslint/utils').TSESTree.ObjectExpression} ObjectExpression
 * @typedef {{type: 'ParenthesizedExpression'; expression: Node}} ParenthesizedExpression
 * @typedef {{identifier: object}} Reference
 * @typedef {{identifiers: ReadonlyArray<object>; references: ReadonlyArray<Reference>}} Variable
 * @typedef {{
 *   getDeclaredVariables(node: object): ReadonlyArray<Variable>;
 *   scopeManager: {
 *     acquire(node: object): {variables: ReadonlyArray<Variable>} | null | undefined;
 *   };
 * }} SourceCodeWithScopes
 */

// Keys we NEVER follow because they point to parents, metadata, or tokens.
const BLOCKLIST = new Set([
	'parent',
	'loc',
	'range',
	'tokens',
	'comments',
	'leadingComments',
	'trailingComments',
]);

/**
 * @param {unknown} value
 * @returns {value is Node}
 */
function isNode(value) {
	return (
		typeof value === 'object' &&
		value !== null &&
		'type' in value &&
		typeof value.type === 'string'
	);
}

/**
 * Recursively walk the AST below `node`, **excluding** nested functions and
 * ignoring cyclic links like `parent`.
 *
 * @param {Node} node
 * @param {(n: Node) => void} visitor
 */
function walk(node, visitor) {
	/** @type {Node[]} */
	const stack = [node];
	/** @type {WeakSet<object>} */
	const seen = new WeakSet();

	while (stack.length) {
		const current = stack.pop();
		if (!current || seen.has(current)) continue;
		seen.add(current);

		visitor(current);

		// Skip going into nested functions
		if (
			current.type === 'FunctionExpression' ||
			current.type === 'ArrowFunctionExpression' ||
			current.type === 'FunctionDeclaration'
		) {
			continue;
		}

		for (const key of Object.keys(current)) {
			if (BLOCKLIST.has(key)) continue;
			const value = /** @type {Record<string, unknown>} */ (
				/** @type {unknown} */ (current)
			)[key];

			if (Array.isArray(value)) {
				for (let i = value.length - 1; i >= 0; i--) {
					if (isNode(value[i])) stack.push(value[i]);
				}
			} else if (isNode(value)) {
				stack.push(value);
			}
		}
	}
}

/**
 * @param {Variable | null | undefined} variable
 * @returns {WeakSet<object> | null}
 */
function getReferenceIdentifiers(variable) {
	if (!variable) return null;

	/** @type {WeakSet<object>} */
	const identifiers = new WeakSet();

	for (const reference of variable.references) {
		identifiers.add(reference.identifier);
	}

	return identifiers;
}

/**
 * @param {SourceCodeWithScopes} sourceCode
 * @param {ArrowFunctionExpression | FunctionExpression} cb
 * @param {object} firstParam
 * @returns {Variable | null}
 */
function getAccumulatorVariable(sourceCode, cb, firstParam) {
	const declaredVariables = sourceCode.getDeclaredVariables(cb);
	const declaredVariable = declaredVariables.find((variable) =>
		variable.identifiers.includes(firstParam)
	);

	if (declaredVariable) return declaredVariable;

	const scope = sourceCode.scopeManager.acquire(cb);
	if (!scope) return null;

	return (
		scope.variables.find((variable) =>
			variable.identifiers.includes(firstParam)
		) || null
	);
}

/**
 * For any returned expression, recursively search for Array OR Object
 * expressions that contain a SpreadElement whose argument **is** the
 * accumulator variable.
 *
 * @param {Node | ParenthesizedExpression | null | undefined} expr
 * @param {string} accName
 * @param {WeakSet<object> | null} accReferences
 * @param {(node: ArrayExpression | ObjectExpression) => void} report
 */
function scanReturnedExpression(expr, accName, accReferences, report) {
	if (!expr) return;

	/**
	 * @param {Node} node
	 * @returns {boolean}
	 */
	function isAccumulatorIdentifier(node) {
		return (
			node.type === 'Identifier' &&
			(accReferences ? accReferences.has(node) : node.name === accName)
		);
	}

	switch (expr.type) {
		// Array literal
		case 'ArrayExpression': {
			const hasAccSpread = expr.elements.some(
				(el) =>
					el &&
					el.type === 'SpreadElement' &&
					isAccumulatorIdentifier(el.argument)
			);
			if (hasAccSpread) report(expr);
			break;
		}

		// Object literal
		case 'ObjectExpression': {
			const hasAccSpread = expr.properties.some(
				(prop) =>
					prop.type === 'SpreadElement' &&
					isAccumulatorIdentifier(prop.argument)
			);
			if (hasAccSpread) report(expr);
			break;
		}

		// Branching
		case 'ConditionalExpression':
			scanReturnedExpression(
				expr.consequent,
				accName,
				accReferences,
				report
			);
			scanReturnedExpression(
				expr.alternate,
				accName,
				accReferences,
				report
			);
			break;
		case 'LogicalExpression':
			scanReturnedExpression(expr.left, accName, accReferences, report);
			scanReturnedExpression(expr.right, accName, accReferences, report);
			break;
		case 'SequenceExpression': {
			const returnedExpression =
				expr.expressions[expr.expressions.length - 1];
			scanReturnedExpression(
				returnedExpression,
				accName,
				accReferences,
				report
			);
			break;
		}
		case 'ParenthesizedExpression':
		case 'TSAsExpression':
		case 'TSSatisfiesExpression':
		case 'TSNonNullExpression':
		case 'TSTypeAssertion':
			scanReturnedExpression(
				expr.expression,
				accName,
				accReferences,
				report
			);
			break;

		// `new Set([...acc, …])` / `new Map([...acc])` — spreading the
		// accumulator into the constructor's array argument is still O(n²).
		case 'NewExpression':
			if (
				expr.callee.type === 'Identifier' &&
				(expr.callee.name === 'Set' || expr.callee.name === 'Map')
			) {
				expr.arguments.forEach((arg) =>
					scanReturnedExpression(arg, accName, accReferences, report)
				);
			}
			break;
		default:
			break;
	}
}

/** @type {RuleModule} */
module.exports = {
	meta: {
		type: 'suggestion',
		docs: {
			description:
				'Disallow spreading the accumulator in the value returned from Array.reduce/reduceRight callbacks (arrays, objects, or new Set/Map wrappers)',
			recommended: false,
		},
		messages: {
			noSpreadInReduce:
				'Avoid spreading the accumulator (`...{{acc}}`) in the value returned from a reduce callback — it turns the loop into O(n²).',
		},
		schema: [],
	},

	/**
	 * @param {import('@typescript-eslint/utils').TSESLint.RuleContext<'noSpreadInReduce', []>} context
	 */
	create(context) {
		const sourceCode = /** @type {SourceCodeWithScopes} */ (
			/** @type {unknown} */ (
				context.sourceCode || context.getSourceCode()
			)
		);

		/**
		 * Is this node a call to `.reduce()`?
		 *
		 * @param {CallExpression} node
		 */
		function isReduceCall(node) {
			return (
				node.callee.type === 'MemberExpression' &&
				!node.callee.computed &&
				node.callee.property.type === 'Identifier' &&
				(node.callee.property.name === 'reduce' ||
					node.callee.property.name === 'reduceRight')
			);
		}

		/**
		 * Examine a callback passed to reduce.
		 *
		 * @param {ArrowFunctionExpression | FunctionExpression} cb
		 */
		function inspectReduceCallback(cb) {
			const firstParam = cb.params[0];
			if (!firstParam || firstParam.type !== 'Identifier') return;
			const accName = firstParam.name;
			const accReferences = getReferenceIdentifiers(
				getAccumulatorVariable(sourceCode, cb, firstParam)
			);

			// Helper that actually files the report
			const report =
				/** @param {ArrayExpression | ObjectExpression} node */ (
					node
				) => {
					context.report({
						node,
						messageId: 'noSpreadInReduce',
						data: {acc: accName},
					});
				};

			// Arrow fn with implicit return
			if (cb.body.type !== 'BlockStatement') {
				scanReturnedExpression(cb.body, accName, accReferences, report);
				return;
			}

			// Walk the block for every ReturnStatement
			walk(cb.body, (node) => {
				if (node.type === 'ReturnStatement' && node.argument) {
					scanReturnedExpression(
						node.argument,
						accName,
						accReferences,
						report
					);
				}
			});
		}

		return {
			/** @param {CallExpression} node */
			CallExpression(node) {
				if (!isReduceCall(node)) return;
				const cb = node.arguments[0];
				if (
					cb &&
					(cb.type === 'FunctionExpression' ||
						cb.type === 'ArrowFunctionExpression')
				) {
					inspectReduceCallback(cb);
				}
			},
		};
	},
};
