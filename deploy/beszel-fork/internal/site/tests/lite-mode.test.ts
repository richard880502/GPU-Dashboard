import { describe, expect, test } from "bun:test"

import { isSoftwareRenderer, resolveLiteMode } from "../src/lib/lite-mode"

describe("isSoftwareRenderer", () => {
	test("detects software renderers", () => {
		expect(isSoftwareRenderer("Microsoft Basic Render Driver")).toBe(true)
		expect(isSoftwareRenderer("llvmpipe (LLVM 15.0.7, 256 bits)")).toBe(true)
		expect(
			isSoftwareRenderer("ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)"),
		).toBe(true)
	})

	test("accepts hardware renderers", () => {
		expect(isSoftwareRenderer("ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)")).toBe(false)
		expect(isSoftwareRenderer("ANGLE (NVIDIA, NVIDIA GeForce RTX 4090 Direct3D11 vs_5_0 ps_5_0, D3D11)")).toBe(
			false,
		)
	})
})

describe("resolveLiteMode", () => {
	test("param beats saved", () => {
		expect(resolveLiteMode("1", "0", () => false)).toBe(true)
		expect(resolveLiteMode("0", "1", () => true)).toBe(false)
	})

	test("saved beats probe", () => {
		expect(resolveLiteMode(null, "1", () => false)).toBe(true)
		expect(resolveLiteMode("auto", "0", () => true)).toBe(false)
	})

	test("probe is used when neither param nor saved decides", () => {
		expect(resolveLiteMode(null, null, () => true)).toBe(true)
		expect(resolveLiteMode(null, null, () => false)).toBe(false)
		expect(resolveLiteMode("other", "other", () => true)).toBe(true)
	})

	test("probe is not called when param or saved decides", () => {
		let calls = 0
		const probe = () => {
			calls++
			return true
		}
		expect(resolveLiteMode("1", null, probe)).toBe(true)
		expect(resolveLiteMode("0", null, probe)).toBe(false)
		expect(resolveLiteMode(null, "1", probe)).toBe(true)
		expect(resolveLiteMode(null, "0", probe)).toBe(false)
		expect(calls).toBe(0)
	})
})
