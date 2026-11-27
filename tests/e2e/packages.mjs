// Installed packages: listing, theme palette, CSS, keymap and command aliases.
import { readFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { startApp } from '../helpers/app.mjs'
import { check, summary } from '../helpers/check.mjs'

const app = await startApp('packages', {
	packages: {
		mint: {
			'manifest.json': JSON.stringify({
				id: 'mint', name: 'Mint', version: '1.0.0', kind: 'theme', appearance: 'dark', palette: 'palette.json'
			}),
			'palette.json': JSON.stringify({ colors: { accent: '#00ff00' } })
		},
		extra: {
			'manifest.json': JSON.stringify({
				id: 'extra', name: 'Extra', version: '2.0.0', kind: 'plugin',
				styles: ['styles.css'], keymap: 'keymap.json',
				commands: [{ id: 'extra:hello', title: 'Extra hello', run: 'app:preferences' }]
			}),
			'styles.css': '.shell { outline-color: rgb(1, 2, 3); }\n',
			'keymap.json': JSON.stringify({ body: { 'mod-shift-y': 'palette:toggle' } })
		}
	}
})
const { send, js, press, type } = app.cdp
for (let i = 0; i < 60; i++) {
	if (await js('!!document.querySelector(".shell")')) break
	await sleep(200)
}
await sleep(300)

await press(',', { ctrl: true })
await sleep(200)

console.log('package list:')
await js(`[...document.querySelectorAll('.preferences-nav button')].find(e=>e.textContent==='Packages').click()`)
await sleep(150)
check('installed packages are listed', await js(`document.querySelector('.preferences-body').textContent.includes('Mint') && document.querySelector('.preferences-body').textContent.includes('Extra')`))

console.log('\ntheme package:')
await js(`[...document.querySelectorAll('.preferences-nav button')].find(e=>e.textContent==='Appearance').click()`)
await sleep(150)
await js(`(() => {const label=[...document.querySelectorAll('.preferences-body label')].find(e=>e.textContent.includes('Theme package'));const s=label.querySelector('select');const set=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set;set.call(s,'mint');s.dispatchEvent(new Event('change',{bubbles:true}));})()`)
await sleep(250)
check('theme palette is applied', await js(`document.documentElement.style.getPropertyValue('--vn-accent') === '#00ff00'`))
check('selected theme is saved', JSON.parse(await readFile(app.settingsPath, 'utf8')).theme === 'mint')

console.log('\nplugin contributions:')
await js(`document.querySelector('.preferences-close').click()`)
await sleep(150)
check('plugin styles are injected', await js(`document.getElementById('vn-package-styles')?.textContent.includes('rgb(1, 2, 3)')`))
await press('y', { ctrl: true, shift: true })
await sleep(200)
check('plugin keymap opens the palette', await js(`!!document.querySelector('.palette')`))
await type('Extra hello')
await sleep(200)
check('plugin command appears in the palette', await js(`document.querySelector('.palette').textContent.includes('Extra hello')`))
await press('Escape')
await sleep(150)

console.log('\ndisabling a package:')
await press(',', { ctrl: true })
await sleep(200)
await js(`[...document.querySelectorAll('.preferences-nav button')].find(e=>e.textContent==='Packages').click()`)
await sleep(150)
await js(`(() => {const label=[...document.querySelectorAll('.preferences-body label')].find(e=>e.textContent.includes('Extra'));label.querySelector('input').click();})()`)
await sleep(500)
check('plugin styles are removed', await js(`!document.getElementById('vn-package-styles')`))
check('disabled state is saved', JSON.parse(await readFile(app.settingsPath, 'utf8')).disabledPackages?.includes('extra'))
await js(`document.querySelector('.preferences-close').click()`)

await app.close()
summary()
