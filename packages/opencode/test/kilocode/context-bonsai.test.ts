import { describe, expect, test } from "bun:test"
import type { Hooks } from "@kilocode/plugin"

import { telemetry as overflowTelemetry } from "../../src/session/overflow"

/**
 * Seam integration test for the Context Bonsai plugin hook surface.
 *
 * This test asserts two things:
 *
 *   1. The `experimental.chat.messages.transform` and
 *      `experimental.chat.system.transform` hook inputs expose the optional
 *      gauge telemetry fields that the Kilo Context Bonsai side-repo plugin
 *      depends on. A type-only mismatch here would break the plugin without
 *      the side-repo tests catching it.
 *
 *   2. The `overflow.telemetry` helper (the single shared-core telemetry
 *      seam) returns sane values for a model with a usable context window,
 *      and degrades to `undefined` when the model has no limit.
 */

describe("context-bonsai seam", () => {
  test("messages.transform input accepts gauge telemetry fields", () => {
    const handler: NonNullable<Hooks["experimental.chat.messages.transform"]> = async (input) => {
      // structural-only check; the compiler will fail if the shape regresses
      const probe: {
        sessionID?: string
        turn?: number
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
        turn?: number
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
