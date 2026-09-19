/**
 * 压缩请求本地化：识别 DSH 的压缩指令消息，并把它改写成中文版本。
 *
 * 这里只做纯数据改写，不依赖任何 harness 内部模块，也不发模型调用：
 * 压缩辅助调用的请求由 `dsh-compaction-basic` 手工构造（不是 loop 构造的
 * 深冻结请求），因此它的最后一条 user 消息可以被插件在 `llm/stream` 瀑布里
 * 换成中文指令。前缀（system、tools、历史消息）保持字节不变，所以 provider
 * 的前缀缓存复用不受影响。
 *
 * 改写只在能确认「这就是压缩指令」时发生；任何不确定的情况都原样放行，
 * 让压缩按英文照常工作，绝不因为本插件而中断。
 *
 * @module dsh-compaction-zh/localize
 */

import type { ContentBlock, GenerateOptions, Message } from '@deepseek-ai/dsh-llm'
import { ZH_COMPACTION_INSTRUCTION, ZH_LANGUAGE_RULE } from './instruction.js'

/** 本地化模式：整条替换，或只替换语言规则行。 */
export type LocalizeMode = 'instruction' | 'rule'

/** 插件配置（全部字段都有默认值）。 */
export interface CompactionZhConfig {
  /** 关掉即不安装监听器。 */
  readonly enabled: boolean
  /** `instruction` 整条替换；`rule` 只替换上游那条英文语言规则。 */
  readonly mode: LocalizeMode
  /** `instruction` 模式使用的完整指令文本。 */
  readonly instruction: string
  /** `rule` 模式使用的语言规则行（不含前导 "- "）。 */
  readonly rule: string
  /** 打开后把每次判定写进 debug 日志。 */
  readonly debug: boolean
}

/** 一次改写的判定结果。`reason` 只用于日志，不改变行为。 */
export type LocalizeOutcome =
  | { readonly changed: true; readonly mode: LocalizeMode }
  | { readonly changed: false; readonly reason: string }

/** 全部合法配置键；拼错的键直接拒绝，而不是静默忽略。 */
const CONFIG_KEYS: ReadonlySet<string> = new Set(['enabled', 'mode', 'instruction', 'rule', 'debug'])

/**
 * 上游压缩指令的特征片段。命中任意一条才认为最后一条 user 消息是压缩指令，
 * 这样别的插件用 `purpose: 'compaction'` 发自己的指令时不会被误改。
 */
const INSTRUCTION_MARKERS: readonly string[] = [
  'acting as a compaction engine',
  'Condense the conversation ABOVE',
  '## Primary Request and Intent',
]

/** 上游那条英文语言规则行（`rule` 模式的替换目标）。 */
const ENGLISH_LANGUAGE_RULE = /^- Write concise English engineering prose\..*$/m

/** 校验并补齐配置；配置写错就抛错，由调用方决定不安装。 */
export function resolveConfig(raw: Record<string, unknown> = {}): CompactionZhConfig {
  for (const key of Object.keys(raw)) {
    if (!CONFIG_KEYS.has(key)) throw new Error('unknown config key(s): ' + key)
  }
  const enabled = raw.enabled ?? true
  if (typeof enabled !== 'boolean') throw new Error('enabled must be a boolean')
  const mode = raw.mode ?? 'instruction'
  if (mode !== 'instruction' && mode !== 'rule') throw new Error("mode must be 'instruction' or 'rule'")
  const instruction = raw.instruction ?? ZH_COMPACTION_INSTRUCTION
  if (typeof instruction !== 'string' || instruction.trim() === '') {
    throw new Error('instruction must be a non-empty string')
  }
  const rule = raw.rule ?? ZH_LANGUAGE_RULE
  if (typeof rule !== 'string' || rule.trim() === '') throw new Error('rule must be a non-empty string')
  const debug = raw.debug ?? false
  if (typeof debug !== 'boolean') throw new Error('debug must be a boolean')
  return { enabled, mode, instruction, rule, debug }
}

/**
 * 原地改写一条压缩请求的尾随指令消息。
 *
 * 只替换消息对象与 `options.messages` 引用，不修改任何已有消息对象；
 * 无法改写时返回原因而不抛错，由调用方继续把原请求交给下游。
 * @param options - 即将进入适配器的请求（`purpose === 'compaction'` 时才会被调用）。
 * @param policy - 已校验的插件配置。
 * @returns 是否改写成功，以及失败原因。
 */
export function localizeCompactionRequest(
  options: GenerateOptions,
  policy: CompactionZhConfig,
): LocalizeOutcome {
  const index = compactionInstructionIndex(options.messages)
  if (index === undefined) return { changed: false, reason: 'no-compaction-instruction' }
  const message = options.messages[index]
  if (message === undefined) return { changed: false, reason: 'no-compaction-instruction' }
  const text = textOf(message)
  if (text === undefined) return { changed: false, reason: 'instruction-is-not-text-only' }

  let replacement: string
  if (policy.mode === 'instruction') {
    replacement = policy.instruction
  } else {
    replacement = text.replace(ENGLISH_LANGUAGE_RULE, '- ' + policy.rule)
    if (replacement === text) return { changed: false, reason: 'language-rule-not-found' }
  }

  // loop 构造的请求是深冻结的，压缩辅助调用不是；冻结时原样放行。
  if (Object.isFrozen(options)) return { changed: false, reason: 'frozen-options' }

  const blocks: ContentBlock[] = [
    ...message.content.filter(block => block.type !== 'text'),
    { type: 'text', text: replacement },
  ]
  const messages = [...options.messages]
  messages[index] = { ...message, content: blocks }
  try {
    options.messages = messages
  } catch {
    return { changed: false, reason: 'readonly-options' }
  }
  return { changed: true, mode: policy.mode }
}

/**
 * 从消息列表末尾找出压缩指令消息的位置。
 * @param messages - 请求的完整消息列表。
 * @returns 命中的下标；没有命中时返回 `undefined`。
 */
export function compactionInstructionIndex(messages: readonly Message[]): number | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message === undefined || message.role !== 'user') continue
    const text = textOf(message)
    if (text === undefined) continue
    if (INSTRUCTION_MARKERS.some(marker => text.includes(marker))) return index
  }
  return undefined
}

/** 仅当消息内容全是文本块时返回其拼接文本，否则返回 `undefined`。 */
function textOf(message: Message): string | undefined {
  if (!message.content.every(block => block.type === 'text')) return undefined
  return message.content
    .map(block => (block.type === 'text' ? block.text : ''))
    .join('\n')
}
