import { t } from "@lingui/core/macro"
import { Trans } from "@lingui/react/macro"
import {
	type ColumnFiltersState,
	type ColumnSizingState,
	type ExpandedState,
	flexRender,
	getCoreRowModel,
	getExpandedRowModel,
	getFilteredRowModel,
	getGroupedRowModel,
	getPaginationRowModel,
	getSortedRowModel,
	type Row,
	type Table as TableType,
	useReactTable,
} from "@tanstack/react-table"
import { memo, type RefObject, useEffect, useMemo, useRef, useState } from "react"
import { DataTablePagination, usePagination } from "@/components/ui/data-table-pagination"
import { Input } from "@/components/ui/input"
import {
	TableFilterInput,
	TableSettingsMenu,
	TableSettingsSection,
	useTableSettings,
} from "@/components/ui/data-table-settings"
import { DropdownMenuCheckboxItem } from "@/components/ui/dropdown-menu"
import { TableBody, TableCell, TableRow } from "@/components/ui/table"
import {
	getColumnWidthStyle,
	getResizableTableProps,
	isCustomSized,
	ResizableTableColGroup,
	ResizableTableHead,
	usePersistedColumnSizing,
	useColumnSizeVars,
} from "@/components/ui/resizable-table"
import { pb, queueUserSettings } from "@/lib/api"
import { mergeContainerRecords } from "@/lib/containers"
import type { ContainerRecord } from "@/types"
import { containerChartCols } from "@/components/containers-table/containers-table-columns"
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { type ContainerHealth, ContainerHealthLabels } from "@/lib/enums"
import { cn, getServerDotColor, matchesTableFilter } from "@/lib/utils"
import { Sheet, SheetTitle, SheetHeader, SheetContent, SheetDescription } from "../ui/sheet"
import { FullscreenContentDialog } from "@/components/ui/fullscreen-content-dialog"
import { HighlightedHtml } from "@/components/ui/highlighted-html"
import { $allSystemsById, $showLogTimestamps, $systems, $userSettings } from "@/lib/stores"
import {
	ChevronDownIcon,
	ChevronUpIcon,
	GroupIcon,
	LoaderCircleIcon,
	MaximizeIcon,
	RefreshCwIcon,
	XIcon,
} from "lucide-react"
import { Separator } from "../ui/separator"
import { isInGroup, mapGroupedRows } from "@/components/ui/table-grouping"
import { $router, Link } from "../router"
import { listenKeys } from "nanostores"
import { useStore } from "@nanostores/react"
import { getPagePath } from "@nanostores/router"
import { LogsDisplay, LogsFullscreenDialog, LogsTimestampToggle } from "@/components/logs-display"
import { IconButton } from "@/components/ui/icon-button"
import { getLogDecorations } from "@/lib/logs"
import { SystemFilter } from "@/components/containers-table/system-filter"
import { countBySystem, filterBySystems, resolveSystemIds, withSystemsParam } from "@/lib/containers-filter"
import { pidSearchText } from "@/lib/container-pids"
import { $containerSystems } from "@/lib/containers-filter-store"

const syntaxTheme = "github-dark-dimmed"

export default function ContainersTable({ systemId }: { systemId?: string }) {
	const [data, setData] = useState<ContainerRecord[] | undefined>(undefined)

	const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([])
	const [columnSizing, setColumnSizing] = usePersistedColumnSizing(`colsize-v3-c-${systemId ? 1 : 0}`)
	const [rowSelection, setRowSelection] = useState({})
	const [globalFilter, setGlobalFilter] = useState("")
	const { pagination, onPaginationChange, resetPageIndex } = usePagination()
	const tableSettings = useTableSettings({
		colsKey: "containerCols",
		sortKey: systemId ? "containerSortModeSystem" : "containerSortMode",
		defaultSort: [{ id: systemId ? "name" : "gpuMem", desc: false }],
		onSortingChange: resetPageIndex,
	})

	// Leave out the ports, stack and disk I/O columns if no container has them
	const hasPorts = !!data?.some((container) => container.ports)
	const hasStack = !!data?.some((container) => container.stack)
	const hasDiskIo = !!data?.some((container) => container.diskIo)
	const columns = useMemo(
		() =>
			containerChartCols.filter((col) => {
				if (systemId && col.id === "system") return false
				if (!hasPorts && col.id === "ports") return false
				if (!hasStack && col.id === "stack") return false
				if (!hasDiskIo && (col.id === "diskRead" || col.id === "diskWrite")) return false
				return true
			}),
		[systemId, hasPorts, hasStack, hasDiskIo]
	)

	const { containerGroupByStack } = useStore($userSettings, { keys: ["containerGroupByStack"] })
	const groupByStack = hasStack && !!containerGroupByStack
	const [expanded, setExpanded] = useState<ExpandedState>({})
	const setGroupByStack = (value: boolean) => {
		$userSettings.setKey("containerGroupByStack", value)
		queueUserSettings({ containerGroupByStack: value })
		resetPageIndex()
	}

	useEffect(() => {
		function fetchData(systemId?: string) {
			return pb
				.collection<ContainerRecord>("containers")
				.getList(0, 2000, {
					fields:
						"id,name,image,updatable,ports,stack,cpu,memory,net,diskIo,diskRead,diskWrite,health,status,system,updated,pid,gpuPid,gpuMemMiB,gpuMemPercent,gpuUtilPercent",
					filter: systemId ? pb.filter("system={:system}", { system: systemId }) : undefined,
					requestKey: `containers-${systemId ?? "all"}`,
				})
				.then(({ items }) => {
					if (items.length === 0) {
						setData((curItems) => {
							if (systemId) {
								return curItems?.filter((item) => item.system !== systemId) ?? []
							}
							return []
						})
						return
					}
					setData((curItems) => mergeContainerRecords(items, curItems))
				})
				.catch((e) => {
					if (!e?.isAbort) console.error(e)
				})
		}

		// initial load
		const initialLoad = fetchData(systemId)

		// if no systemId, pull system containers after every system update
		if (!systemId) {
			return $allSystemsById.listen((_value, oldValue, systemId) => {
				// skip newly added systems (initial population of the store)
				if (oldValue[systemId]) {
					// wait for initial load so its older snapshot can't overwrite newer data
					initialLoad.then(() => fetchData(systemId))
				}
			})
		}

		// if systemId, fetch containers after the system is updated
		return listenKeys($allSystemsById, [systemId], (_newSystems) => {
			fetchData(systemId)
		})
	}, [])

	// gpu-monitoring fork: narrow the all-containers list to some servers (URL + local storage)
	const selectedNames = useStore($containerSystems)
	const systems = useStore($systems)
	const selectedIds = useMemo(
		() => (systemId ? [] : resolveSystemIds(selectedNames, systems)),
		[systemId, selectedNames, systems]
	)
	const selectionKey = selectedIds.join(",")
	const tableData = useMemo(() => filterBySystems(data ?? [], selectedIds), [data, selectionKey])
	const systemCounts = useMemo(() => countBySystem(data), [data])

	// keep the selection in the address bar, so a reload or a shared link shows the same list
	useEffect(() => {
		if (systemId) return
		const apply = (names: readonly string[]) => {
			const { pathname, search, hash } = window.location
			const next = withSystemsParam(search, names)
			if (next !== search) window.history.replaceState(window.history.state, "", pathname + next + hash)
		}
		apply($containerSystems.get())
		return $containerSystems.listen(apply)
	}, [systemId])

	// a different server selection starts from the first page
	useEffect(() => {
		resetPageIndex()
	}, [selectionKey])

	const table = useReactTable({
		data: tableData,
		columns,
		getCoreRowModel: getCoreRowModel(),
		getSortedRowModel: getSortedRowModel(),
		getFilteredRowModel: getFilteredRowModel(),
		getPaginationRowModel: getPaginationRowModel(),
		getGroupedRowModel: getGroupedRowModel(),
		// gpu-monitoring fork: key rows by container id, not by array position. Every system
		// refresh moves that system's containers to the front of the data, so index ids changed
		// about once a second and React rebuilt every row, which swallowed clicks mid-press.
		getRowId: (record) => record.id,
		getExpandedRowModel: getExpandedRowModel(),
		// keep stacks open across data refreshes
		autoResetExpanded: false,
		// the stack is shown on the group row instead
		groupedColumnMode: "remove",
		onExpandedChange: setExpanded,
		autoResetPageIndex: false,
		onPaginationChange,
		onSortingChange: tableSettings.onSortingChange,
		onColumnFiltersChange: setColumnFilters,
		onColumnVisibilityChange: tableSettings.onColumnVisibilityChange,
		onColumnSizingChange: setColumnSizing,
		columnResizeMode: "onChange",
		onRowSelectionChange: setRowSelection,
		defaultColumn: {
			sortUndefined: "last",
			size: 100,
			minSize: 0,
			// no default aggregation (shown as raw text), so group rows only fill columns that define one
			aggregatedCell: undefined,
			aggregationFn: undefined,
		},
		state: {
			sorting: tableSettings.sorting,
			columnFilters,
			columnVisibility: tableSettings.columnVisibility,
			columnSizing,
			rowSelection,
			globalFilter,
			grouping: groupByStack ? ["stack"] : [],
			expanded,
			pagination,
		},
		onGlobalFilterChange: (value) => {
			setGlobalFilter(value)
			resetPageIndex()
		},
		globalFilterFn: (row, _columnId, filterValue) => {
			const container = row.original
			return matchesTableFilter(
				filterValue,
				$allSystemsById.get()[container.system]?.name,
				container.id,
				container.name,
				container.stack,
				ContainerHealthLabels[container.health as ContainerHealth],
				container.status,
				container.image,
				container.ports,
				// gpu-monitoring fork: main and GPU process PIDs are searchable too
				pidSearchText(container.pid, container.gpuPid)
			)
		},
	})

	const rows = table.getRowModel().rows
	const visibleColumns = table.getVisibleLeafColumns()

	return (
		<Card className="@container w-full px-3 py-5 sm:py-6 sm:px-6">
			<CardHeader className="p-0 mb-3 sm:mb-4">
				<div className="grid md:flex gap-x-5 gap-y-3 w-full items-end">
					<div className="px-2 sm:px-1">
						<CardTitle className="mb-2">
							<Trans>All Containers</Trans>
						</CardTitle>
						<CardDescription className="flex">
							<Trans>Click on a container to view more information.</Trans>
						</CardDescription>
					</div>
					<div className="flex gap-2 ms-auto w-full md:w-auto">
						{!systemId && <SystemFilter counts={systemCounts} />}
						<TableFilterInput value={globalFilter} onChange={table.setGlobalFilter} />
						<TableSettingsMenu table={table}>
							{hasStack ? (
								<TableSettingsSection Icon={GroupIcon} title={<Trans>Group By</Trans>}>
									<DropdownMenuCheckboxItem
										onSelect={(e) => e.preventDefault()}
										checked={groupByStack}
										onCheckedChange={(value) => setGroupByStack(!!value)}
									>
										{t({ message: "Stack", context: "Docker stack" })}
									</DropdownMenuCheckboxItem>
								</TableSettingsSection>
							) : null}
						</TableSettingsMenu>
					</div>
				</div>
			</CardHeader>
			<div className="rounded-md">
				<AllContainersTable
					table={table}
					rows={rows}
					colLength={visibleColumns.length}
					visibleColumnsKey={visibleColumns.map((column) => column.id).join(",")}
					data={data}
					columnSizing={columnSizing}
				/>
			</div>
			<DataTablePagination table={table} showSelected={false} />
		</Card>
	)
}

const AllContainersTable = memo(function AllContainersTable({
	table,
	rows,
	colLength,
	visibleColumnsKey,
	data,
	columnSizing,
}: {
	table: TableType<ContainerRecord>
	rows: Row<ContainerRecord>[]
	colLength: number
	visibleColumnsKey: string
	data: ContainerRecord[] | undefined
	columnSizing: ColumnSizingState
}) {
	const activeContainer = useRef<ContainerRecord | null>(null)
	const [sheetOpen, setSheetOpen] = useState(false)
	const openSheet = (container: ContainerRecord) => {
		activeContainer.current = container
		setSheetOpen(true)
	}

	const customSized = isCustomSized(columnSizing)
	const columnSizeVars = useColumnSizeVars(table, columnSizing, "container-col")
	const tableProps = getResizableTableProps("container-col", customSized)

	return (
		<div className="max-w-full relative overflow-auto border rounded-md" style={columnSizeVars}>
			<table className={cn("text-sm h-full text-nowrap", tableProps.className)} style={tableProps.style}>
				<ResizableTableColGroup table={table} prefix="container-col" customSized={customSized} />
				<ResizableTableHead
					table={table}
					prefix="container-col"
					customSized={customSized}
					columnSizing={columnSizing}
					originalHeadStyle={(width) => ({ width })}
				/>
				<TableBody>
					{rows.length ? (
						mapGroupedRows(rows, (row) => (
							<ContainerTableRow
								key={row.id}
								row={row}
								openSheet={openSheet}
								visibleColumnsKey={visibleColumnsKey}
								customSized={customSized}
							/>
						))
					) : (
						<TableRow>
							<TableCell colSpan={colLength} className="h-37 text-center pointer-events-none">
								{data ? (
									<Trans>No results.</Trans>
								) : (
									<LoaderCircleIcon className="animate-spin size-10 opacity-60 mx-auto" />
								)}
							</TableCell>
						</TableRow>
					)}
				</TableBody>
			</table>
			<ContainerSheet sheetOpen={sheetOpen} setSheetOpen={setSheetOpen} activeContainer={activeContainer} />
		</div>
	)
})

// Returns both the shiki-highlighted HTML (the default view) and the raw
// text (kept around so a search can run over real log content instead of
// shiki's generated markup).
async function getLogs(container: ContainerRecord): Promise<{ html: string; raw: string }> {
	try {
		const [{ highlighter }, logsResp] = await Promise.all([
			import("@/lib/shiki"),
			pb.send<{ logs: string }>("/api/beszel/containers/logs", {
				system: container.system,
				container: container.id,
			}),
		])
		const raw = logsResp.logs ?? ""
		const html = raw
			? highlighter.codeToHtml(raw, {
					lang: "log",
					theme: syntaxTheme,
					decorations: getLogDecorations(raw),
				})
			: t`No results.`
		return { html, raw }
	} catch (error) {
		console.error(error)
		// say so instead of an empty panel, which looks like "no logs"
		return { html: escapeHtml(t`Could not load logs. The container may have been removed.`), raw: "" }
	}
}

function escapeHtml(s: string): string {
	return s.replace(
		/[&<>"']/g,
		(c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string
	)
}

function escapeRegExp(s: string): string {
	return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

// Same leading timestamps getLogTimestampDecorations marks; the plain-text
// search view drops them when timestamps are hidden, so matches line up with
// what is on screen.
const LOG_TIMESTAMP_PREFIX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2}) /gm

// Renders raw log text (not shiki's markup -- searching that would mean
// matching against syntax-highlighting <span> tags) as escaped, whitespace-
// preserving HTML with every case-insensitive match of `query` wrapped in a
// <mark>, the `activeIndex`-th one flagged so callers can scroll to it.
function highlightLogMatches(raw: string, query: string, activeIndex: number): { html: string; count: number } {
	const matches = raw.match(new RegExp(escapeRegExp(query), "gi"))
	if (!matches) {
		return { html: escapeHtml(raw), count: 0 }
	}
	const parts = raw.split(new RegExp(escapeRegExp(query), "gi"))
	let html = ""
	parts.forEach((part, i) => {
		html += escapeHtml(part)
		if (i < matches.length) {
			const current = i === activeIndex
			html += `<mark class="rounded-sm px-0.5 ${
				current ? "log-match-current bg-orange-400 text-black" : "bg-yellow-400/60 text-black"
			}">${escapeHtml(matches[i])}</mark>`
		}
	})
	return { html, count: matches.length }
}

function LogSearchBar({
	search,
	setSearch,
	matchCount,
	activeMatch,
	onNavigate,
}: {
	search: string
	setSearch: (value: string) => void
	matchCount: number
	activeMatch: number
	onNavigate: (dir: 1 | -1) => void
}) {
	return (
		<div className="flex-1 max-w-72 flex items-center gap-1 min-w-0">
			{/* the clear button is positioned against the input, not the whole bar,
			    so it doesn't sit on top of the match counter */}
			<div className="relative flex-1 min-w-0">
				<Input
					value={search}
					onChange={(e) => setSearch(e.target.value)}
					onKeyDown={(e) => {
						if (e.key === "Enter") {
							e.preventDefault()
							onNavigate(e.shiftKey ? -1 : 1)
						}
					}}
					placeholder={t`Search logs...`}
					className="h-8 pe-7"
				/>
				{search && (
					<button
						type="button"
						onClick={() => setSearch("")}
						className="absolute end-1.5 top-1/2 -translate-y-1/2 opacity-60 hover:opacity-100"
						aria-label={t`Clear search`}
					>
						<XIcon className="size-3.5" />
					</button>
				)}
			</div>
			{search.trim() && (
				<div className="flex items-center gap-0.5 text-xs text-muted-foreground tabular-nums shrink-0">
					<button
						type="button"
						onClick={() => onNavigate(-1)}
						disabled={matchCount === 0}
						className="p-1 opacity-70 hover:opacity-100 disabled:opacity-30"
						aria-label={t`Previous match`}
					>
						<ChevronUpIcon className="size-3.5" />
					</button>
					<button
						type="button"
						onClick={() => onNavigate(1)}
						disabled={matchCount === 0}
						className="p-1 opacity-70 hover:opacity-100 disabled:opacity-30"
						aria-label={t`Next match`}
					>
						<ChevronDownIcon className="size-3.5" />
					</button>
					<span className="min-w-11 text-center">{matchCount ? `${activeMatch + 1}/${matchCount}` : "0/0"}</span>
				</div>
			)}
		</div>
	)
}

async function getInfoHtml(container: ContainerRecord): Promise<{ html: string; pid?: number }> {
	try {
		let [{ highlighter }, { info }] = await Promise.all([
			import("@/lib/shiki"),
			pb.send<{ info: string }>("/api/beszel/containers/info", {
				system: container.system,
				container: container.id,
			}),
		])
		let pid: number | undefined
		try {
			const parsed = JSON.parse(info)
			pid = parsed?.State?.Pid || undefined
			info = JSON.stringify(parsed, null, 2)
		} catch (_) {}
		const html = info ? highlighter.codeToHtml(info, { lang: "json", theme: syntaxTheme }) : t`No results.`
		return { html, pid }
	} catch (error) {
		console.error(error)
		return { html: escapeHtml(t`Could not load container details. The container may have been removed.`) }
	}
}

// Exported for the GPU status table, which opens the same sheet for a GPU
// process's container (gpu-monitoring fork addition).
export function ContainerSheet({
	sheetOpen,
	setSheetOpen,
	activeContainer,
}: {
	sheetOpen: boolean
	setSheetOpen: (open: boolean) => void
	activeContainer: RefObject<ContainerRecord | null>
}) {
	const [logsHtml, setLogsHtml] = useState<string>("")
	const [logsRaw, setLogsRaw] = useState<string>("")
	const [logsSearch, setLogsSearch] = useState<string>("")
	const [activeMatch, setActiveMatch] = useState<number>(0)
	const [infoDisplay, setInfoDisplay] = useState<string>("")
	const [pid, setPid] = useState<number | undefined>(undefined)
	const [logsFullscreenOpen, setLogsFullscreenOpen] = useState<boolean>(false)
	const [infoFullscreenOpen, setInfoFullscreenOpen] = useState<boolean>(false)
	const [isRefreshingLogs, setIsRefreshingLogs] = useState<boolean>(false)
	const logsContainerRef = useRef<HTMLDivElement>(null)
	const showTimestamps = useStore($showLogTimestamps)

	const container = activeContainer.current
	const searching = logsSearch.trim() !== ""

	const { html: searchHtml, count: matchCount } = useMemo(() => {
		if (!searching) return { html: "", count: 0 }
		const text = showTimestamps ? logsRaw : logsRaw.replace(LOG_TIMESTAMP_PREFIX, "")
		return highlightLogMatches(text, logsSearch.trim(), activeMatch)
	}, [logsRaw, logsSearch, activeMatch, searching, showTimestamps])
	const logsDisplay = searching ? searchHtml : logsHtml

	const navigateMatch = (dir: 1 | -1) => {
		setActiveMatch((i) => (matchCount ? (i + dir + matchCount) % matchCount : 0))
	}

	function scrollLogsToBottom() {
		if (logsContainerRef.current) {
			logsContainerRef.current.scrollTo({ top: logsContainerRef.current.scrollHeight })
		}
	}

	// While a search is active, follow the current match instead of pinning
	// to the bottom of the log.
	useEffect(() => {
		if (!searching) return
		logsContainerRef.current?.querySelector(".log-match-current")?.scrollIntoView({ block: "center" })
	}, [logsDisplay, searching])

	useEffect(() => {
		setActiveMatch(0)
	}, [logsSearch])

	const refreshLogs = async () => {
		if (!container) return
		setIsRefreshingLogs(true)
		const startTime = Date.now()

		try {
			const logs = await getLogs(container)
			setLogsHtml(logs.html)
			setLogsRaw(logs.raw)
			if (!searching) {
				setTimeout(scrollLogsToBottom, 20)
			}
		} catch (error) {
			console.error(error)
		} finally {
			// Ensure minimum spin duration of 800ms
			const elapsed = Date.now() - startTime
			const remaining = Math.max(0, 500 - elapsed)
			setTimeout(() => {
				setIsRefreshingLogs(false)
			}, remaining)
		}
	}

	useEffect(() => {
		setLogsHtml("")
		setLogsRaw("")
		setLogsSearch("")
		setInfoDisplay("")
		setPid(undefined)
		if (!container) return
		;(async () => {
			const [logs, info] = await Promise.all([getLogs(container), getInfoHtml(container)])
			setLogsHtml(logs.html)
			setLogsRaw(logs.raw)
			setInfoDisplay(info.html)
			setPid(info.pid)
			setTimeout(scrollLogsToBottom, 20)
		})()
	}, [container])

	if (!container) return null

	const searchBar = (
		<LogSearchBar
			search={logsSearch}
			setSearch={setLogsSearch}
			matchCount={matchCount}
			activeMatch={activeMatch}
			onNavigate={navigateMatch}
		/>
	)
	const systemName = $allSystemsById.get()[container.system]?.name ?? ""

	return (
		<>
			<LogsFullscreenDialog
				open={logsFullscreenOpen}
				onOpenChange={setLogsFullscreenOpen}
				logsDisplay={logsDisplay}
				name={container.name}
				onRefresh={refreshLogs}
				isRefreshing={isRefreshingLogs}
				toolbar={searchBar}
				contentClassName={searching ? "whitespace-pre-wrap font-mono" : undefined}
				scrollToSelector={searching ? ".log-match-current" : undefined}
			/>
			<FullscreenContentDialog
				open={infoFullscreenOpen}
				onOpenChange={setInfoFullscreenOpen}
				title={`${container.name} info`}
			>
				<HighlightedHtml html={infoDisplay} />
			</FullscreenContentDialog>
			<Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
				<SheetContent className="w-full sm:max-w-220 p-2">
					<SheetHeader>
						<SheetTitle>{container.name}</SheetTitle>
						<SheetDescription className="flex flex-wrap items-center gap-x-2 gap-y-1">
							<Link
								className="hover:underline font-medium inline-flex items-center gap-1.5"
								href={getPagePath($router, "system", { id: container.system })}
							>
								<span
									className={cn(
										"inline-block size-1.5 rounded-full shrink-0",
										getServerDotColor(
											systemName,
											Object.values($allSystemsById.get()).map((s) => s.name)
										)
									)}
								/>
								{systemName}
							</Link>
							<Separator orientation="vertical" className="h-2.5 bg-muted-foreground opacity-70" />
							{container.status}
							<Separator orientation="vertical" className="h-2.5 bg-muted-foreground opacity-70" />
							{container.image}
							<Separator orientation="vertical" className="h-2.5 bg-muted-foreground opacity-70" />
							{container.id}
							{pid !== undefined && (
								<>
									<Separator orientation="vertical" className="h-2.5 bg-muted-foreground opacity-70" />
									PID {pid}
								</>
							)}
						</SheetDescription>
					</SheetHeader>
					<div className="px-3 pb-3 -mt-4 flex flex-col gap-3 h-full items-start">
						<div className="flex items-center w-full gap-2">
							<h3 className="shrink-0">{t`Logs`}</h3>
							{searchBar}
							<LogsTimestampToggle className="ms-auto" />
							<IconButton label={t`Refresh`} onClick={refreshLogs} disabled={isRefreshingLogs}>
								<RefreshCwIcon
									className={`size-4 transition-transform duration-300 ${isRefreshingLogs ? "animate-spin" : ""}`}
								/>
							</IconButton>
							<IconButton label={t`Fullscreen`} onClick={() => setLogsFullscreenOpen(true)}>
								<MaximizeIcon className="size-4" />
							</IconButton>
						</div>
						<LogsDisplay
							logsDisplay={logsDisplay}
							containerRef={logsContainerRef}
							className={searching ? "whitespace-pre-wrap font-mono" : undefined}
						/>
						<div className="flex items-center w-full">
							<h3>{t`Detail`}</h3>
							<IconButton label={t`Fullscreen`} onClick={() => setInfoFullscreenOpen(true)} className="ms-auto">
								<MaximizeIcon className="size-4" />
							</IconButton>
						</div>
						<div
							className={cn(
								"grow h-[calc(50dvh-4rem)] w-full overflow-auto p-3 rounded-md bg-gh-dark text-white text-sm",
								!infoDisplay && "animate-pulse"
							)}
						>
							<HighlightedHtml html={infoDisplay} />
						</div>
					</div>
				</SheetContent>
			</Sheet>
		</>
	)
}

const ContainerTableRow = memo(function ContainerTableRow({
	row,
	openSheet,
	customSized,
	visibleColumnsKey: _visibleColumnsKey,
}: {
	row: Row<ContainerRecord>
	openSheet: (container: ContainerRecord) => void
	customSized: boolean
	// Column visibility doesn't change the row object identity, so this prop exists only
	// to force a re-render (and a fresh row.getVisibleCells() read) when columns are toggled.
	visibleColumnsKey: string
}) {
	return (
		<TableRow
			data-state={row.getIsSelected() && "selected"}
			className="cursor-pointer transition-opacity"
			onClick={() => openSheet(row.original)}
		>
			{row.getVisibleCells().map((cell, i) => (
				<TableCell
					key={cell.id}
					className={cn("py-0 ps-4.5", customSized && "overflow-hidden", i === 0 && isInGroup(row) && "ps-10")}
					style={{
						height: 54,
						...getColumnWidthStyle("container-col", cell.column.id, customSized, { width: cell.column.getSize() }),
					}}
				>
					{flexRender(cell.column.columnDef.cell, cell.getContext())}
				</TableCell>
			))}
		</TableRow>
	)
})
