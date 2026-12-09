import { execFile as execFileCallback } from 'node:child_process'
import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { basename, isAbsolute, join, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { rejectSymlinks } from './fs'
import type { HistoryStatus, Revision } from '../shared/types'

const execFile = promisify(execFileCallback)

/** Fallback identity only when the user has not configured one for this repo. */
const IDENTITY = ['-c', 'user.name=voidnotes', '-c', 'user.email=voidnotes@localhost']
const FIELDS = '%x1f'
const SEPARATOR = '\x1f'
const FORMAT = `%H${FIELDS}%an${FIELDS}%ae${FIELDS}%aI${FIELDS}%s%x00`

interface Run {
	ok: boolean
	stdout: string
}

/** Revision history over the vault's own git repository. */
export class HistoryStore {
	private root: string
	private writer: ((relPath: string, raw: string) => Promise<void>) | undefined

	constructor(root: string, writer?: (relPath: string, raw: string) => Promise<void>) {
		this.root = resolve(root)
		if (writer) this.writer = writer
	}

	get path(): string {
		return this.root
	}

	private rel(relPath: string): string {
		if (!relPath || isAbsolute(relPath)) throw new Error(`invalid note path: ${relPath}`)
		const abs = resolve(this.root, relPath)
		if (abs !== this.root && !abs.startsWith(this.root + sep)) {
			throw new Error(`note path escapes the vault: ${relPath}`)
		}
		rejectSymlinks(this.root, relPath)
		return relPath.replace(/\\/g, '/')
	}

	private hash(hash: string): string {
		if (!/^[0-9a-f]{7,40}$/.test(hash)) throw new Error(`invalid revision: ${hash}`)
		return hash
	}

	private async run(args: string[]): Promise<Run> {
		try {
			const { stdout } = await execFile('git', args, {
				cwd: this.root,
				timeout: 10_000,
				maxBuffer: 16 * 1024 * 1024,
				env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }
			})
			return { ok: true, stdout }
		} catch (error) {
			const stderr = (error as { stderr?: string }).stderr ?? ''
			throw new Error(stderr.trim() || (error as Error).message)
		}
	}

	private async tryRun(args: string[]): Promise<Run> {
		try {
			return await this.run(args)
		} catch {
			return { ok: false, stdout: '' }
		}
	}

	private async identityArgs(): Promise<string[]> {
		const name = await this.tryRun(['config', 'user.name'])
		const email = await this.tryRun(['config', 'user.email'])
		return name.ok && name.stdout.trim() && email.ok && email.stdout.trim() ? [] : IDENTITY
	}

	private parseRevision(record: string): Revision | null {
		// git --format appends a newline after each NUL-terminated record; that
		// newline belongs to the separator, not to the subject. Do not trim the
		// record itself — author names and subjects may have meaningful spaces.
		const clean = record.replace(/^\n/, '')
		if (!clean) return null
		const fields = clean.split(SEPARATOR)
		const [hash, author, email, date, ...subject] = fields
		if (!hash || !date) return null
		return {
			hash,
			short: hash.slice(0, 7),
			author: author ?? '',
			email: email ?? '',
			date,
			subject: subject.join(SEPARATOR)
		}
	}

	async status(): Promise<HistoryStatus> {
		const version = await this.tryRun(['--version'])
		if (!version.ok) return { git: false, repo: false, branch: null, commits: 0, dirty: false }
		const top = await this.tryRun(['rev-parse', '--show-toplevel'])
		if (!top.ok || resolve(top.stdout.trim()) !== this.root) {
			return { git: true, repo: false, branch: null, commits: 0, dirty: false }
		}
		const branch = await this.tryRun(['rev-parse', '--abbrev-ref', 'HEAD'])
		const count = await this.tryRun(['rev-list', '--count', 'HEAD'])
		const changes = await this.tryRun(['status', '--porcelain'])
		return {
			git: true,
			repo: true,
			branch: branch.ok ? branch.stdout.trim() : null,
			commits: count.ok ? Number.parseInt(count.stdout.trim(), 10) || 0 : 0,
			dirty: changes.stdout.trim().length > 0
		}
	}

	async init(message = 'Initial snapshot'): Promise<HistoryStatus> {
		await this.run(['init'])
		await this.snapshot(message)
		return this.status()
	}

	async head(): Promise<Revision | null> {
		const result = await this.tryRun(['log', '-1', `--format=${FORMAT}`])
		if (!result.ok) return null
		return this.parseRevision(result.stdout.split('\0')[0] ?? '')
	}

	async commits(relPath: string, limit = 30): Promise<Revision[]> {
		const rel = this.rel(relPath)
		const result = await this.tryRun(['log', '--follow', `-n`, String(limit), `--format=${FORMAT}`, '--', rel])
		if (!result.ok) return []
		return result.stdout
			.split('\0')
			.map((record) => this.parseRevision(record))
			.filter((revision): revision is Revision => revision !== null)
	}

	async tracked(relPath: string): Promise<boolean> {
		const rel = this.rel(relPath)
		return (await this.tryRun(['ls-files', '--error-unmatch', '--', rel])).ok
	}

	async dirty(relPath: string): Promise<boolean> {
		const rel = this.rel(relPath)
		const result = await this.tryRun(['status', '--porcelain', '--', rel])
		return result.stdout.trim().length > 0
	}

	async diff(relPath: string, revision: string): Promise<string> {
		const rel = this.rel(relPath)
		const hash = this.hash(revision)
		const parents = (await this.run(['rev-list', '--parents', '-n', '1', hash])).stdout.trim().split(/\s+/)
		const parent = parents[1]
		let patch = parent
			? (await this.run(['diff', '--no-color', '--unified=3', parent, hash, '--', rel])).stdout
			: (await this.run(['show', '--no-color', '--format=', '--unified=3', hash, '--', rel])).stdout
		if (!patch.trim()) {
			// The note was renamed: show the whole commit instead.
			patch = (await this.run(['show', '--no-color', '--format=', '--unified=3', hash])).stdout
		}
		return patch
	}

	async show(relPath: string, revision: string): Promise<string | null> {
		const rel = this.rel(relPath)
		const hash = this.hash(revision)
		const direct = await this.tryRun(['show', `${hash}:${rel}`])
		if (direct.ok) return direct.stdout
		const names = (await this.tryRun(['show', '--format=', '--name-only', hash])).stdout
			.split('\n')
			.map((name) => name.trim())
			.filter((name) => name.endsWith('.md'))
		// The fallback exists for renames. Never substitute an unrelated note
		// just because it was the only file touched by the commit.
		if (names.length === 1 && basename(names[0] ?? '') === basename(relPath)) {
			const fallback = await this.tryRun(['show', `${hash}:${names[0]}`])
			if (fallback.ok) return fallback.stdout
		}
		return null
	}

	async restore(relPath: string, revision: string): Promise<void> {
		const content = await this.show(relPath, revision)
		if (content === null) throw new Error('that version has no content for this note')
		if (this.writer) await this.writer(relPath, content)
		else await writeFile(resolve(this.root, this.rel(relPath)), content, 'utf8')
	}

	async snapshot(message?: string): Promise<Revision | null> {
		// Stage only notes and vault metadata — never secrets or unrelated
		// files a user happens to keep in the vault folder.
		const pathspecs = ['*.md']
		if (existsSync(join(this.root, '.vault'))) pathspecs.push('.vault')
		await this.run(['add', '-A', '--', ...pathspecs])
		const staged = await this.tryRun(['diff', '--cached', '--quiet'])
		if (staged.ok) return null // nothing to commit
		const when = new Date().toISOString().slice(0, 16).replace('T', ' ')
		await this.run([
			...await this.identityArgs(),
			'commit',
			'-m',
			message ?? `Snapshot ${when}`
		])
		return this.head()
	}
}
