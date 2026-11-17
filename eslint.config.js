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
		ignores: ['out/**', 'node_modules/**']
	}
)
