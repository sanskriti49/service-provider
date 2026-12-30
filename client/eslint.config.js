import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";

const jsxUsesVarsPlugin = {
	rules: {
		"jsx-uses-vars": {
			meta: { type: "problem", schema: [] },
			create(context) {
				return {
					JSXOpeningElement(node) {
						if (node.name.type === "JSXIdentifier") {
							if (/^[A-Z_$]/.test(node.name.name)) {
								context.sourceCode.markVariableAsUsed(node.name.name, node);
							}
						} else if (node.name.type === "JSXMemberExpression") {
							let target = node.name.object;
							while (target?.type === "JSXMemberExpression") {
								target = target.object;
							}
							if (target?.type === "JSXIdentifier") {
								context.sourceCode.markVariableAsUsed(target.name, node);
							}
						}
					},
				};
			},
		},
	},
};

export default [
	{ ignores: ["dist", "node_modules", "test"] },
	{
		files: ["**/*.{js,jsx}"],
		languageOptions: {
			ecmaVersion: 2020,
			globals: globals.browser,
			parserOptions: {
				ecmaVersion: "latest",
				ecmaFeatures: { jsx: true },
				sourceType: "module",
			},
		},
		plugins: {
			"react-hooks": reactHooks,
			"react-refresh": reactRefresh,
			local: jsxUsesVarsPlugin,
		},
		rules: {
			...js.configs.recommended.rules,
			...reactHooks.configs.recommended.rules,
			"local/jsx-uses-vars": "error",
			"no-unused-vars": ["warn", { varsIgnorePattern: "^_", argsIgnorePattern: "^_" }],
			"react-refresh/only-export-components": [
				"warn",
				{ allowConstantExport: true },
			],
		},
	},
];
