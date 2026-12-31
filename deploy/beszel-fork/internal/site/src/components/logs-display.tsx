import { t } from "@lingui/core/macro"
import { useStore } from "@nanostores/react"
import { ClockIcon, RefreshCwIcon } from "lucide-react"
import { type ReactNode, type RefObject, useEffect, useRef } from "react"
import { IconButton, type IconButtonProps } from "@/components/ui/icon-button"
import { FullscreenContentDialog } from "@/components/ui/fullscreen-content-dialog"
import { HighlightedHtml } from "@/components/ui/highlighted-html"
import { $showLogTimestamps, toggleLogTimestamps } from "@/lib/stores"
import { cn } from "@/lib/utils"

type LogsDisplayProps = {
	logsDisplay: string
	containerRef: RefObject<HTMLDivElement | null>
	/** gpu-monitoring fork: extra classes, e.g. for the plain-text search view */
	className?: string
}

// Timestamp visibility is a single persisted preference shared by all log views.
export function LogsTimestampToggle({
	className,
	onDarkBackground,
}: Pick<IconButtonProps, "className" | "onDarkBackground">) {
	const showTimestamps = useStore($showLogTimestamps)
	return (
		<IconButton
			label={showTimestamps ? t`Hide timestamps` : t`Show timestamps`}
			onClick={toggleLogTimestamps}
			onDarkBackground={onDarkBackground}
			className={cn(showTimestamps && !onDarkBackground && "bg-accent text-accent-foreground", className)}
			aria-label={t`Show timestamps`}
			aria-pressed={showTimestamps}
		>
			<ClockIcon className="size-4" />
		</IconButton>
	)
}

// Shared by Docker and systemd service sheets so logs behave identically.
export function LogsDisplay({ logsDisplay, containerRef, className }: LogsDisplayProps) {
	const showTimestamps = useStore($showLogTimestamps)
	return (
		<div
			ref={containerRef}
			className={cn(
				"max-h-[calc(50dvh-10rem)] w-full overflow-auto p-3 rounded-md bg-gh-dark text-white text-sm",
				!showTimestamps && "[&_.log-timestamp]:hidden",
				!logsDisplay && ["animate-pulse", "h-full"],
				className
			)}
		>
			<HighlightedHtml html={logsDisplay} />
		</div>
	)
}

export function LogsFullscreenDialog({
	open,
	onOpenChange,
	logsDisplay,
	name,
	onRefresh,
	isRefreshing,
	toolbar,
	contentClassName,
	scrollToSelector,
}: {
	open: boolean
	onOpenChange: (open: boolean) => void
	logsDisplay: string
	name: string
	onRefresh: () => void | Promise<void>
	isRefreshing: boolean
	// gpu-monitoring fork additions (container log search):
	/** rendered in the dialog's top-left corner */
	toolbar?: ReactNode
	contentClassName?: string
	/** scroll this element into view instead of to the bottom (e.g. the current match) */
	scrollToSelector?: string
}) {
	const showTimestamps = useStore($showLogTimestamps)
	const outerContainerRef = useRef<HTMLDivElement>(null)

	useEffect(() => {
		if (open && logsDisplay) {
			setTimeout(() => {
				const container = outerContainerRef.current
				if (!container) return
				if (scrollToSelector) {
					container.querySelector(scrollToSelector)?.scrollIntoView({ block: "center" })
				} else {
					container.scrollTop = container.scrollHeight
				}
			}, 50)
		}
	}, [open, logsDisplay, scrollToSelector])

	return (
		<FullscreenContentDialog
			open={open}
			onOpenChange={onOpenChange}
			title={`${name} logs`}
			scrollRef={outerContainerRef}
			contentClassName={cn(!showTimestamps && "[&_.log-timestamp]:hidden", contentClassName)}
			startToolbar={toolbar}
			toolbar={
				<>
					<LogsTimestampToggle onDarkBackground />
					<IconButton label={t`Refresh`} onClick={onRefresh} disabled={isRefreshing} onDarkBackground>
						<RefreshCwIcon className={cn("size-4 transition-transform duration-300", isRefreshing && "animate-spin")} />
					</IconButton>
				</>
			}
		>
			<HighlightedHtml html={logsDisplay} />
		</FullscreenContentDialog>
	)
}
