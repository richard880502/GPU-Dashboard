// Lite mode
//
// Remote desktops and VDIs usually have no GPU acceleration: the browser then reports a software
// renderer such as "Microsoft Basic Render Driver" and composites everything on the CPU. There,
// backdrop-filter blur and the fixed background gradients are extremely expensive, so we detect
// the missing hardware acceleration and toggle a `lite` class on <html>, which the stylesheet
// uses to turn blur, gradients and animations off.
//
// Query parameter overrides:
//   ?lite=1     force lite mode (stored)
//   ?lite=0     force full mode (stored)
//   ?lite=auto  forget the stored choice and probe again

export const LITE_MODE_STORAGE_KEY = "beszel-lite-mode"

const SOFTWARE_RENDERER_RE = /swiftshader|llvmpipe|softpipe|basic render driver|software/i

export function isSoftwareRenderer(renderer: string): boolean {
	return SOFTWARE_RENDERER_RE.test(renderer)
}

export function probeSoftwareRendering(): boolean {
	try {
		const canvas = document.createElement("canvas")
		const gl = canvas.getContext("webgl", { failIfMajorPerformanceCaveat: true })
		// no context at all means no usable (hardware) acceleration
		if (!gl) return true

		let renderer: unknown = gl.getParameter(gl.RENDERER)
		const debugInfo = gl.getExtension("WEBGL_debug_renderer_info")
		if (debugInfo) {
			renderer = gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL)
		}

		const loseContext = gl.getExtension("WEBGL_lose_context")
		if (loseContext) loseContext.loseContext()

		return isSoftwareRenderer(String(renderer))
	} catch {
		// never degrade the UI because the probe failed
		return false
	}
}

export function resolveLiteMode(param: string | null, saved: string | null, probe: () => boolean): boolean {
	if (param === "1") return true
	if (param === "0") return false
	if (saved === "1") return true
	if (saved === "0") return false
	return probe()
}

export function initLiteMode(): boolean {
	const param = new URLSearchParams(window.location.search).get("lite")

	try {
		if (param === "1" || param === "0") {
			window.localStorage.setItem(LITE_MODE_STORAGE_KEY, param)
		} else if (param === "auto") {
			window.localStorage.removeItem(LITE_MODE_STORAGE_KEY)
		}
	} catch {
		// storage can throw in private windows or when it is blocked
	}

	let saved: string | null = null
	try {
		saved = window.localStorage.getItem(LITE_MODE_STORAGE_KEY)
	} catch {
		saved = null
	}

	const result = resolveLiteMode(param === "auto" ? null : param, saved, probeSoftwareRendering)
	document.documentElement.classList.toggle("lite", result)
	return result
}
