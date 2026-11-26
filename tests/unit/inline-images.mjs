// Scanning markdown image ranges for the editor's inline widgets.
import { loadModule } from '../helpers/bundle.mjs'
import { check, section, summary } from '../helpers/check.mjs'

const { findImages } = await loadModule('inline-images', 'src/renderer/src/inline-images.ts')

section('scanning')
const doc = 'Before\n\n![shot](../assets/one.png)\n\n![wide](img/two.jpg){width=120}\n\nAfter'
const images = findImages(doc, 0, doc.length)
check('finds both images', images.length === 2, JSON.stringify(images))
check('first image has alt, src and exact range', images[0].alt === 'shot' && images[0].src === '../assets/one.png' && doc.slice(images[0].from, images[0].to) === '![shot](../assets/one.png)')
check('second image keeps its width', images[1].alt === 'wide' && images[1].width === 120)
check('ranges are ordered and non-overlapping', images[0].to < images[1].from)

section('range filtering')
check('range before an image finds nothing', findImages(doc, 0, 5).length === 0)
check('range inside an image finds it', findImages(doc, images[0].from + 2, images[0].to - 2).length === 1)
check('range after the last image finds nothing', findImages(doc, images[1].to, doc.length).length === 0)
check('plain text has no images', findImages('just text', 0, 9).length === 0)

summary()
