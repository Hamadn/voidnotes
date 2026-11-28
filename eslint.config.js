import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'
import security from 'eslint-plugin-security'

export default tseslint.config(
	...tseslint.configs.recommended,
	{
		files: ['src/**/*.{ts,tsx}'],
		extends: [tseslint.configs.recommendedTypeChecked],
		languageOptions: {
			parserOptions: {
				projectService: true,
				tsconfigRootDir: import.meta.dirname
			}
		},
		rules: {
			// Async work must be awaited, returned, or explicitly marked with void.
			'@typescript-eslint/no-floating-promises': 'error',
			// React event props are typed void; async handlers wrapped in `void` are fine.
			'@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: false }],
			// JSON/YAML parsers return `any`; assertions there are intentional.
			'@typescript-eslint/no-unnecessary-type-assertion': 'off',
			'@typescript-eslint/restrict-template-expressions': 'off',
			'@typescript-eslint/require-await': 'off',
			'no-empty': 'error'
		}
	},
	{
		files: ['src/main/**/*.ts', 'src/shared/**/*.ts'],
		plugins: { security },
		rules: {
			'security/detect-object-injection': 'off', // most lookups are validated records
			'security/detect-non-literal-fs-filename': 'off', // all paths go through fs.ts
			'security/detect-child-process': 'off', // history uses execFile with fixed argv
			'security/detect-unsafe-regex': 'error',
			'security/detect-eval-with-expression': 'error',
			'security/detect-no-csrf-before-method-override': 'error'
		}
	},
	{
		files: ['src/renderer/src/**/*.{ts,tsx}'],
		plugins: { 'react-hooks': reactHooks },
		rules: {
			...reactHooks.configs.recommended.rules
		}
	},
	{
		files: ['tests/**/*.mjs'],
		rules: {
			// Suite headers bind a standard set of helpers; not every suite uses all of them.
			'@typescript-eslint/no-unused-vars': 'off'
		}
	},
	{
		ignores: ['out/**', 'node_modules/**', 'tests/tmp/**']
	}
)
