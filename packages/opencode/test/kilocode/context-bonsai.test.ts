import { describe, expect, test } from "bun:test"
import { readFile, stat } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { parse as parseJsonc } from "jsonc-parser"
import type { Hooks } from "@kilocode/plugin"

import { telemetry as overflowTelemetry } from "../../src/session/overflow"
import { pluginSpecifier, resolvePluginSpec } from "../../src/config/plugin"

/**
 * Seam integration test for the Context Bonsai plugin hook surface.
 *
 * Responsibilities:
 *
 *   1. Real-load regression guard: parse `.opencode/opencode.jsonc`, resolve
 *      the Context Bonsai plugin spec against the config file's directory
 *      (the same resolution Kilo's loader performs), verify the resolved
 *      file exists, dynamically import it, invoke the default export, and
 *      assert it returns a Hooks object that registers both Context Bonsai
 *      tools plus the two transform hooks. If the plugin path typo
 *      reappears, this test fails.
 *
 *   2. Gauge telemetry shape: the `experimental.chat.messages.transform`
 *      and `experimental.chat.system.transform` hook inputs expose the
 *      optional telemetry fields the plugin depends on.
 *
 *   3. `overflow.telemetry` math: returns sane numbers for a model with a
 *      usable context window, honors `cfg.compaction?.reserved`, and
 *      degrades to `undefined` when the model has no limit.
 */

const CONFIG_PATH = path.resolve(__dirname, "../../../../.opencode/opencode.jsonc")

describe("context-bonsai seam", () => {
  test("configured plugin spec resolves to a real file and registers both tools and hooks", async () => {
    const raw = await readFile(CONFIG_PATH, "utf8")
    const cfg = parseJsonc(raw) as { plugin?: string[] }
    expect(Array.isArray(cfg.plugin)).toBe(true)
    const bonsaiSpec = cfg.plugin!.find((s) => pluginSpecifier(s).includes("kilo_context_bonsai"))
    expect(bonsaiSpec).toBeDefined()

    const resolved = await resolvePluginSpec(bonsaiSpec!, CONFIG_PATH)
    const resolvedSpec = pluginSpecifier(resolved)
    const resolvedPath = resolvedSpec.startsWith("file://") ? fileURLToPath(resolvedSpec) : resolvedSpec
    const info = await stat(resolvedPath)
    expect(info.isFile()).toBe(true)

    const mod = (await import(pathToFileURL(resolvedPath).href)) as {
      default: (input: any, options?: any) => Promise<Hooks>
    }
    expect(typeof mod.default).toBe("function")

    // Inert representative input sufficient for the factory's cwd/worktree fallback.
    const hooks = await mod.default({ directory: process.cwd(), worktree: process.cwd() })
    expect(hooks.tool).toBeDefined()
    expect(typeof hooks.tool!["context-bonsai-prune"]).toBe("object")
    expect(typeof hooks.tool!["context-bonsai-retrieve"]).toBe("object")
    expect(typeof hooks["experimental.chat.messages.transform"]).toBe("function")
    expect(typeof hooks["experimental.chat.system.transform"]).toBe("function")
  })

  test("plugin module exposes only a default export function", async () => {
    const resolved = await resolvePluginSpec(
      (parseJsonc(await readFile(CONFIG_PATH, "utf8")) as { plugin: string[] }).plugin.find((s) =>
        pluginSpecifier(s).includes("kilo_context_bonsai"),
      )!,
      CONFIG_PATH,
    )
    const resolvedSpec = pluginSpecifier(resolved)
    const resolvedPath = resolvedSpec.startsWith("file://") ? fileURLToPath(resolvedSpec) : resolvedSpec
    const mod = (await import(pathToFileURL(resolvedPath).href)) as Record<string, unknown>
    // Kilo's legacy plugin loader invokes every function-valued named export as a
    // plugin. The Context Bonsai entry deliberately exports only `default` so
    // that `Object.values(mod)` yields a single callable the loader understands.
    const fnExports = Object.entries(mod).filter(([, v]) => typeof v === "function")
    expect(fnExports.map(([k]) => k)).toEqual(["default"])
  })

  test("messages.transform input accepts gauge telemetry fields", () => {
    const handler: NonNullable<Hooks["experimental.chat.messages.transform"]> = async (input) => {
      // structural-only check; the compiler will fail if the shape regresses
      const probe: {
        sessionID?: string
        usedTokens?: number
        usableBudget?: number
        percentUsed?: number
      } = input
      expect(probe).toBeDefined()
    }
    expect(typeof handler).toBe("function")
  })

  test("system.transform input accepts gauge telemetry fields", () => {
    const handler: NonNullable<Hooks["experimental.chat.system.transform"]> = async (input) => {
      const probe: {
        sessionID?: string
        usedTokens?: number
        usableBudget?: number
        percentUsed?: number
      } = input
      expect(probe).toBeDefined()
    }
    expect(typeof handler).toBe("function")
  })

  test("overflow.telemetry derives usedTokens and usableBudget", () => {
    const t = overflowTelemetry({
      tokens: {
        input: 40_000,
        output: 2_000,
        reasoning: 0,
        cache: { read: 8_000, write: 0 },
      },
      model: {
        limit: { context: 200_000, input: 180_000, output: 8_000 },
      } as any,
      reserved: 20_000,
    })
    expect(t).toBeDefined()
    expect(t!.usedTokens).toBe(50_000)
    expect(t!.usableBudget).toBe(160_000)
    expect(t!.percentUsed).toBeCloseTo((50_000 / 160_000) * 100)
  })

  test("overflow.telemetry honors cfg.compaction.reserved", () => {
    const t = overflowTelemetry({
      tokens: {
        input: 10_000,
        output: 0,
        reasoning: 0,
        cache: { read: 0, write: 0 },
      },
      model: {
        limit: { context: 200_000, input: 180_000, output: 8_000 },
      } as any,
      cfg: { compaction: { reserved: 30_000 } } as any,
    })
    expect(t).toBeDefined()
    expect(t!.usableBudget).toBe(180_000 - 30_000)
  })

  test("overflow.telemetry returns undefined when model has no context limit", () => {
    const t = overflowTelemetry({
      tokens: {
        input: 1,
        output: 0,
        reasoning: 0,
        cache: { read: 0, write: 0 },
      },
      model: { limit: { context: 0, input: 0, output: 0 } } as any,
    })
    expect(t).toBeUndefined()
  })
})
