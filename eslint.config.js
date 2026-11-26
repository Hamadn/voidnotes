import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'

export default tseslint.config(
	...tseslint.configs.recommended,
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
