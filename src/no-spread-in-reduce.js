/*───────────────────────────────────────────────────────────────────────────*\
  Types
\*───────────────────────────────────────────────────────────────────────────*/
/**
 * @typedef {import('@typescript-eslint/utils').TSESLint.RuleModule<'noSpreadInReduce', []>} RuleModule
 * @typedef {import('@typescript-eslint/utils').TSESTree.Node} Node
 * @typedef {import('@typescript-eslint/utils').TSESTree.CallExpression} CallExpression
 * @typedef {import('@typescript-eslint/utils').TSESTree.ArrowFunctionExpression} ArrowFunctionExpression
 * @typedef {import('@typescript-eslint/utils').TSESTree.FunctionExpression} FunctionExpression
 * @typedef {import('@typescript-eslint/utils').TSESTree.ArrayExpression} ArrayExpression
 * @typedef {import('@typescript-eslint/utils').TSESTree.ObjectExpression} ObjectExpression
 * @typedef {{type: 'ParenthesizedExpression'; expression: Node}} ParenthesizedExpression
 */

/*───────────────────────────────────────────────────────────────────────────*\
  Helpers
\*───────────────────────────────────────────────────────────────────────────*/

/**
 * Recursively walk the AST below `node`, **excluding** nested functions and
 * ignoring cyclic links like `parent`.
 *
 * @param {unknown} value
 * @returns {value is Node}
 */
function isNode(value) {
	return (
		typeof value === "object" &&
		value !== null &&
		"type" in value &&
		typeof value.type === "string"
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

	// Keys we NEVER follow because they point to parents, metadata, or tokens
	const BLOCKLIST = new Set([
		"parent",
		"loc",
		"range",
		"tokens",
		"comments",
		"leadingComments",
		"trailingComments",
	]);

	while (stack.length) {
		const current = stack.pop();
		if (!current || seen.has(current)) continue;
		seen.add(current);

		visitor(current);

		// Skip going into nested functions
		if (
			current.type === "FunctionExpression" ||
			current.type === "ArrowFunctionExpression" ||
			current.type === "FunctionDeclaration"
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
 * For any expression, recursively search for top-level Array OR Object
 * expressions that contain a SpreadElement whose argument **is** the
 * accumulator identifier.
 *
 * @param {Node | ParenthesizedExpression | null | undefined} expr
 * @param {string} accName
 * @param {(node: ArrayExpression | ObjectExpression) => void} report
 */
function scanReturnedExpression(expr, accName, report) {
	if (!expr) return;

	switch (expr.type) {
		// ───────────────────────────────────────────────────────── Array literal
		case "ArrayExpression": {
			const hasAccSpread = expr.elements.some(
				(el) =>
					el &&
					el.type === "SpreadElement" &&
					el.argument.type === "Identifier" &&
					el.argument.name === accName,
			);
			if (hasAccSpread) report(expr);
			break;
		}

		// ───────────────────────────────────────────────────────── Object literal
		case "ObjectExpression": {
			const hasAccSpread = expr.properties.some(
				(prop) =>
					prop.type === "SpreadElement" &&
					prop.argument.type === "Identifier" &&
					prop.argument.name === accName,
			);
			if (hasAccSpread) report(expr);
			break;
		}

		// ───────────────────────────────────────────────────────── Branching
		case "ConditionalExpression":
			scanReturnedExpression(expr.consequent, accName, report);
			scanReturnedExpression(expr.alternate, accName, report);
			break;
		case "LogicalExpression":
			scanReturnedExpression(expr.left, accName, report);
			scanReturnedExpression(expr.right, accName, report);
			break;
		case "SequenceExpression":
			expr.expressions.forEach((e) =>
				scanReturnedExpression(e, accName, report),
			);
			break;
		case "ParenthesizedExpression":
			scanReturnedExpression(expr.expression, accName, report);
			break;

		// ─────────────────────────────────────────────── Set / Map wrappers
		// `new Set([...acc, …])` / `new Map([...acc])` — spreading the
		// accumulator into the constructor's array argument is still O(n²).
		case "NewExpression":
			if (
				expr.callee.type === "Identifier" &&
				(expr.callee.name === "Set" || expr.callee.name === "Map")
			) {
				expr.arguments.forEach((arg) =>
					scanReturnedExpression(arg, accName, report),
				);
			}
			break;
		default:
			break;
	}
}

/*───────────────────────────────────────────────────────────────────────────*\
  Rule
\*───────────────────────────────────────────────────────────────────────────*/

/** @type {RuleModule} */
module.exports = {
	meta: {
		type: "suggestion",
		docs: {
			description:
				"Disallow spreading the accumulator in the value returned from Array.reduce/reduceRight callbacks (arrays, objects, or new Set/Map wrappers)",
			recommended: false,
		},
		messages: {
			noSpreadInReduce:
				"Avoid spreading the accumulator (`...{{acc}}`) in the value returned from a reduce callback — it turns the loop into O(n²).",
		},
		schema: [],
	},

	/**
	 * @param {import('@typescript-eslint/utils').TSESLint.RuleContext<'noSpreadInReduce', []>} context
	 */
	create(context) {
		/**
		 * Is this node a call to `.reduce()`?
		 *
		 * @param {CallExpression} node
		 */
		function isReduceCall(node) {
			return (
				node.callee.type === "MemberExpression" &&
				!node.callee.computed &&
				node.callee.property.type === "Identifier" &&
				(node.callee.property.name === "reduce" ||
					node.callee.property.name === "reduceRight")
			);
		}

		/**
		 * Examine a callback passed to reduce.
		 *
		 * @param {ArrowFunctionExpression | FunctionExpression} cb
		 */
		function inspectReduceCallback(cb) {
			const firstParam = cb.params[0];
			if (!firstParam || firstParam.type !== "Identifier") return;
			const accName = firstParam.name;

			// Helper that actually files the report
			const report =
				/** @param {ArrayExpression | ObjectExpression} node */ (
					node,
				) => {
					context.report({
						node,
						messageId: "noSpreadInReduce",
						data: { acc: accName },
					});
				};

			// Arrow fn with implicit return
			if (cb.body.type !== "BlockStatement") {
				scanReturnedExpression(cb.body, accName, report);
				return;
			}

			// Walk the block for every ReturnStatement
			walk(cb.body, (node) => {
				if (node.type === "ReturnStatement" && node.argument) {
					scanReturnedExpression(node.argument, accName, report);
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
					(cb.type === "FunctionExpression" ||
						cb.type === "ArrowFunctionExpression")
				) {
					inspectReduceCallback(cb);
				}
			},
		};
	},
};
