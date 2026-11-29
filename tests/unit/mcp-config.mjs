// The MCP server must never attach Basic credentials to a remote URL.
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { check, section, summary } from '../helpers/check.mjs'
import { root } from '../helpers/paths.mjs'

function start(url) {
	return spawnSync(process.execPath, [join(root, 'mcp', 'server.mjs')], {
		cwd: root,
		encoding: 'utf8',
		input: '',
		timeout: 5000,
		env: {
			...process.env,
			VOIDNOTES_SERVER_URL: url,
			VOIDNOTES_USERNAME: 'tester',
			VOIDNOTES_PASSWORD: 'secret'
		}
	})
}

section('mcp base url validation')
const remote = start('http://evil.test')
check('remote base URL is rejected', remote.status !== 0 && remote.stderr.includes('loopback'))
const malformed = start('not a url')
check('malformed base URL is rejected', malformed.status !== 0)
const credentials = start('http://user:pass@127.0.0.1:19841')
check('URL-embedded credentials are rejected', credentials.status !== 0 && credentials.stderr.includes('credentials'))
const loopback = start('http://127.0.0.1:19841')
check('loopback base URL passes validation', loopback.stderr.includes('running on stdio'))

summary()
