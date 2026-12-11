// IPC payload schemas: valid renderer calls pass, hostile shapes are rejected.
import { loadModule } from '../helpers/bundle.mjs'
import { check, summary } from '../helpers/check.mjs'

const { SettingsPatch, FrontmatterPatch, NotePath, NotebookPath, MetaKind, MetaValues, asString } =
	await loadModule('schemas', 'src/shared/schemas.ts')

console.log('settings patches:')
check('valid patch parses', SettingsPatch.safeParse({ viewMode: 'split', editor: { fontSize: 15 } }).success)
check('unknown keys are rejected', !SettingsPatch.safeParse({ vaultPath: '/x', evil: true }).success)
check('bad enum is rejected', !SettingsPatch.safeParse({ appearance: 'neon' }).success)
check('non-loopback bind is rejected', !SettingsPatch.safeParse({ localServer: { bind: '0.0.0.0' } }).success)

const { VIEW_MODES, SORT_ORDERS, DEFAULT_EDITOR_PREFERENCES } = await loadModule('types', 'src/shared/types.ts')
check('view modes and sort orders come from one list',
	VIEW_MODES.every((mode) => SettingsPatch.safeParse({ viewMode: mode }).success) &&
	SORT_ORDERS.every((order) => SettingsPatch.safeParse({ sort: order }).success) &&
	!SettingsPatch.safeParse({ viewMode: 'quad' }).success)

// Adding a default preference without adding it to the schema would silently
// drop it on the next save — this fails the moment the two lists drift.
const canonical = (value) =>
	JSON.stringify(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
const patchedEditor = SettingsPatch.parse({ editor: DEFAULT_EDITOR_PREFERENCES }).editor
check('every default editor preference survives the settings schema',
	canonical(patchedEditor) === canonical(DEFAULT_EDITOR_PREFERENCES),
	`dropped: ${Object.keys(DEFAULT_EDITOR_PREFERENCES).filter((key) => !(key in patchedEditor)).join(',') || 'none'}`)

console.log('\nfrontmatter patches:')
check('valid patch parses', FrontmatterPatch.safeParse({ status: 'active', pinned: true, tags: ['a'] }).success)
check('undefined removes a key', FrontmatterPatch.safeParse({ pinned: undefined }).success)
check('prototype keys are rejected', !FrontmatterPatch.safeParse(JSON.parse('{"__proto__":{}}')).success)
check('nested objects are rejected', !FrontmatterPatch.safeParse({ title: { x: 1 } }).success)

console.log('\npaths and strings:')
check('traversal is rejected', !NotePath.safeParse('a/../b.md').success)
check('backslash traversal is rejected', !NotePath.safeParse('a\\..\\..\\b.md').success)
check('mixed-separator traversal is rejected', !NotePath.safeParse('a\\../b.md').success)
check('absolute path is rejected', !NotePath.safeParse('/etc/passwd').success)
check('NUL byte is rejected', !NotePath.safeParse('a\0b.md').success)
check('Windows-style absolute path is rejected', !NotePath.safeParse('C:\\Users\\x\\note.md').success)
check('leading backslash is rejected', !NotePath.safeParse('\\etc\\passwd').success)
check('normal path parses', NotePath.safeParse('work/a.md').success)
check('empty notebook means the vault root', NotebookPath.safeParse('').success)
check('nested notebook parses', NotebookPath.safeParse('work/deep').success)
check('notebook traversal is rejected', !NotebookPath.safeParse('..\\escape').success)
check('dot-notebooks are rejected', !NotebookPath.safeParse('.trash').success && !NotebookPath.safeParse('work/.hidden').success && !NotebookPath.safeParse('.vault\\templates').success)
check('a dotted name inside a segment is fine', NotebookPath.safeParse('work/my.folder').success)
check('meta kind is constrained', !MetaKind.safeParse('trash').success)
check('non-string meta values are rejected', !MetaValues.safeParse({ a: 1 }).success)
check('asString rejects numbers', (() => {
	try { asString(1); return false } catch { return true }
})())

summary()
