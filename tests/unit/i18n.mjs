// Central message catalog and explicit-locale date formatting.
import { loadModule } from '../helpers/bundle.mjs'
import { check, summary } from '../helpers/check.mjs'

const { MESSAGES, UI_LOCALE, formatDate, t } = await loadModule('i18n', 'src/shared/i18n.ts')

check('catalog returns the English message', t('confirm.cancel') === 'Cancel')
check('placeholders are interpolated', t('confirm.trash.many', { count: 3 }) === 'Move 3 notes to trash?')
check('quoted placeholders are interpolated', t('confirm.uninstall', { id: 'mint' }) === 'Uninstall package "mint"?')
check('all catalog values are strings', Object.values(MESSAGES).every((value) => typeof value === 'string'))
const iso = '2026-01-02T03:04:05.000Z'
check('dates use the explicit UI locale', formatDate(iso) === new Date(iso).toLocaleString(UI_LOCALE))
check('invalid dates pass through unchanged', formatDate('not a date') === 'not a date')

summary()
