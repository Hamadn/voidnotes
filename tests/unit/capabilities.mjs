// Only directories returned by a native dialog may be used for plan writes.
import { loadModule } from '../helpers/bundle.mjs'
import { check, section, summary } from '../helpers/check.mjs'

const { DirectoryCapabilities } = await loadModule('capabilities', 'src/main/capabilities.ts')
const caps = new DirectoryCapabilities()

section('directory capabilities')
check('unknown directory is rejected', !caps.has('/projects/voidnotes'))
caps.approve('/projects/voidnotes')
check('approved directory is accepted', caps.has('/projects/voidnotes'))
check('equivalent paths are accepted', caps.has('/projects/./voidnotes') && caps.has('/projects/other/../voidnotes'))
check('child directory is not implied', !caps.has('/projects/voidnotes/sub'))
check('parent directory is not implied', !caps.has('/projects'))

summary()
