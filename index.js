const {name, version} = require('./package.json');

module.exports = {
	meta: {
		name,
		version,
		namespace: 'no-spread-in-reduce',
	},
	rules: {
		'no-spread-in-reduce': require('./src/no-spread-in-reduce.js'),
	},
};
