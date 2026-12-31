import { t } from "@lingui/core/macro"
import { XIcon } from "lucide-react"
import type { ReactNode, Ref } from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"

export function FullscreenContentDialog({
	open,
	onOpenChange,
	title,
	children,
	toolbar,
	startToolbar,
	scrollRef,
	contentClassName,
}: {
	open: boolean
	onOpenChange: (open: boolean) => void
	title: string
	children: ReactNode
	toolbar?: ReactNode
	/** gpu-monitoring fork: rendered in the top-left corner (container log search) */
	startToolbar?: ReactNode
	scrollRef?: Ref<HTMLDivElement>
	contentClassName?: string
}) {
	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent
				aria-describedby={undefined}
				showCloseButton={false}
				className="w-[calc(100vw-20px)] h-[calc(100dvh-20px)] max-w-none p-0 bg-gh-dark border-0 text-white"
			>
				<DialogTitle className="sr-only">{title}</DialogTitle>
				<div ref={scrollRef} className="absolute inset-x-0 bottom-0 top-12 overflow-auto">
					<div className={cn("min-h-full w-full p-3 leading-relaxed rounded-md bg-gh-dark text-sm", contentClassName)}>
						{children}
					</div>
				</div>
				{startToolbar && <div className="absolute start-3 top-2 z-10">{startToolbar}</div>}
				{toolbar && <div className="absolute end-10 top-2 flex items-center">{toolbar}</div>}
				<Button
					variant="ghost"
					size="icon"
					aria-label={t`Dismiss`}
					className="absolute end-2 top-2 size-8 text-white hover:bg-white/10 hover:text-white opacity-70 transition-opacity hover:opacity-100"
					asChild
				>
					<DialogClose>
						<XIcon className="size-4" />
					</DialogClose>
				</Button>
			</DialogContent>
		</Dialog>
	)
}
