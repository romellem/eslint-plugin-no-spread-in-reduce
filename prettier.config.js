/**
 * @type {import('prettier').Config}
 * @see https://prettier.io/docs/configuration
 */
const config = {
	plugins: ['prettier-plugin-jsdoc'],
	trailingComma: 'es5',
	tabWidth: 4,
	useTabs: true,
	semi: true,
	singleQuote: true,
};

module.exports = config;
