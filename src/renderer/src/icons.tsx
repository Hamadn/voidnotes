/** Small, original outline icons. They inherit `currentColor` from their row. */

interface IconProps {
	className?: string
}

function Icon({ className, children }: IconProps & { children: React.ReactNode }): React.JSX.Element {
	return (
		<svg
			className={className}
			viewBox="0 0 16 16"
			width="14"
			height="14"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.4"
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
		>
			{children}
		</svg>
	)
}

export function AllNotesIcon(props: IconProps): React.JSX.Element {
	return (
		<Icon {...props}>
			<rect x="2.5" y="5" width="10" height="8" rx="1.2" />
			<path d="M4.5 2.5h9a1 1 0 0 1 1 1V10" />
		</Icon>
	)
}

export function FolderIcon(props: IconProps): React.JSX.Element {
	return (
		<Icon {...props}>
			<path d="M2 4.5h4.2l1.4 1.6H14v6.3H2z" />
		</Icon>
	)
}

export function ChevronIcon({ className }: IconProps): React.JSX.Element {
	return (
		<Icon {...(className !== undefined ? { className } : {})}>
			<path d="M6 3.5 10.5 8 6 12.5" />
		</Icon>
	)
}

export function TagIcon(props: IconProps): React.JSX.Element {
	return (
		<Icon {...props}>
			<path d="M8.6 2.2H13.8v5.2L7.5 13.7 2.3 8.5z" />
			<circle cx="11" cy="5" r="0.9" />
		</Icon>
	)
}

export function TemplateIcon(props: IconProps): React.JSX.Element {
	return (
		<Icon {...props}>
			<path d="M4 2h4.8l3.2 3.2V14H4z" />
			<path d="M8.8 2v3.2H12M6.2 8.3h3.6M6.2 10.8h3.6" />
		</Icon>
	)
}

export function TrashIcon(props: IconProps): React.JSX.Element {
	return (
		<Icon {...props}>
			<path d="M3 4.4h10M6 4.4V2.8h4v1.6M4.6 4.4l.6 8.8h5.6l.6-8.8" />
		</Icon>
	)
}

export function PinIcon(props: IconProps): React.JSX.Element {
	return (
		<Icon {...props}>
			<path d="M6 2.2h4l-.7 3.4 2.1 2.2H4.6l2.1-2.2z" />
			<path d="M8 7.8V13.8" />
		</Icon>
	)
}

export function SearchIcon(props: IconProps): React.JSX.Element {
	return (
		<Icon {...props}>
			<circle cx="7" cy="7" r="3.6" />
			<path d="m9.8 9.8 3.4 3.4" />
		</Icon>
	)
}

export function StatusIcon({ status }: { status: string }): React.JSX.Element {
	return <span role="img" className={`status-dot status-${status}`} aria-label={`Status: ${status}`} />
}
