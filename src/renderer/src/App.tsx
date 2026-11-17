function App(): React.JSX.Element {
	return (
		<main className="welcome">
			<h1>voidnotes</h1>
			<p>
				electron {window.voidnotes.versions.electron} · chrome{' '}
				{window.voidnotes.versions.chrome}
			</p>
			<p className="hint">skeleton — the editor arrives in step 3</p>
		</main>
	)
}

export default App
