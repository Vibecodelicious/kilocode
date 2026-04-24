import type { Config } from "@/config"
import type { Provider } from "@/provider"
import { ProviderTransform } from "@/provider"
import type { MessageV2 } from "./message-v2"

const COMPACTION_BUFFER = 20_000

export function isOverflow(input: { cfg: Config.Info; tokens: MessageV2.Assistant["tokens"]; model: Provider.Model }) {
  if (input.cfg.compaction?.auto === false) return false
  const context = input.model.limit.context
  if (context === 0) return false

  const count =
    input.tokens.total || input.tokens.input + input.tokens.output + input.tokens.cache.read + input.tokens.cache.write

  const reserved =
    input.cfg.compaction?.reserved ?? Math.min(COMPACTION_BUFFER, ProviderTransform.maxOutputTokens(input.model))
  const usable = input.model.limit.input
    ? input.model.limit.input - reserved
    : context - ProviderTransform.maxOutputTokens(input.model)
  return count >= usable
}

// kilocode_change start - telemetry surface for Context Bonsai gauge plugin
export type Telemetry = {
  usedTokens: number
  usableBudget: number
  percentUsed: number
}

/**
 * Derive gauge telemetry from the latest assistant tokens and the active model.
 * Returns undefined when the model exposes no usable context limit. Uses the
 * same reserved/usable math as isOverflow() minus the auto-compaction gate.
 *
 * Accepts either `cfg` (to mirror isOverflow exactly, honoring
 * cfg.compaction?.reserved) or an explicit `reserved` override. When both are
 * provided, the explicit `reserved` wins.
 */
export function telemetry(input: {
  tokens: MessageV2.Assistant["tokens"]
  model: Provider.Model
  cfg?: Config.Info
  reserved?: number
}): Telemetry | undefined {
  const context = input.model.limit.context
  if (context === 0) return undefined

  const used =
    input.tokens.total || input.tokens.input + input.tokens.output + input.tokens.cache.read + input.tokens.cache.write

  const reserved =
    input.reserved ??
    input.cfg?.compaction?.reserved ??
    Math.min(COMPACTION_BUFFER, ProviderTransform.maxOutputTokens(input.model))
  const usable = input.model.limit.input
    ? input.model.limit.input - reserved
    : context - ProviderTransform.maxOutputTokens(input.model)
  if (usable <= 0) return undefined
  return {
    usedTokens: used,
    usableBudget: usable,
    percentUsed: (used / usable) * 100,
  }
}
// kilocode_change end
