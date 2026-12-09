/**
 * 压缩请求本地化：识别 DSH 的压缩指令消息，并把它改写成中文版本。
 *
 * 这里只做纯数据改写，不依赖任何 harness 内部模块，也不发模型调用：
 * 压缩辅助调用的请求由 `dsh-compaction-basic` 手工构造（不是 loop 构造的
 * 深冻结请求）。即使尾消息被冻结，也可以在 `llm/stream` 瀑布里替换
 * `options.messages` 引用。前缀（system、tools、历史消息）保持字节不变，所以 provider
 * 的前缀缓存复用不受影响。
 *
 * 改写只在能确认「这就是压缩指令」时发生；任何不确定的情况都原样放行，
 * 让压缩按英文照常工作，绝不因为本插件而中断。
 *
 * @module dsh-compaction-zh/localize
 */

import type { ContentBlock, GenerateOptions } from '@deepseek-ai/dsh-llm'
import { ZH_COMPACTION_INSTRUCTION, ZH_LANGUAGE_RULE } from './instruction.js'

/** 同时接受历史消息和没有持久化身份的辅助请求消息。 */
type RequestMessage = {
  readonly role: string
  readonly content: readonly ContentBlock[]
}

/** 本地化模式：适配默认指令，或只调整语言规则。 */
export type LocalizeMode = 'instruction' | 'rule'

/** 插件配置（全部字段都有默认值）。 */
export interface CompactionZhConfig {
  /** 关掉即不安装监听器。 */
  readonly enabled: boolean
  /** `instruction` 适配默认指令或整条自定义替换；`rule` 替换或补充语言规则。 */
  readonly mode: LocalizeMode
  /** 内置值兼容新旧格式；其它文本在 `instruction` 模式下整条替换。 */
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
 * 旧版上游压缩指令的特征片段。命中任意一条才认为尾随 user 消息是压缩指令，
 * 这样别的插件用 `purpose: 'compaction'` 发自己的指令时不会被误改。
 */
const INSTRUCTION_MARKERS: readonly string[] = [
  'acting as a compaction engine',
  'Condense the conversation ABOVE',
  '## Primary Request and Intent',
]

/** 当前上游的检查点交接指令开头。 */
const CHECKPOINT_MARKER = 'You are performing a CONTEXT CHECKPOINT COMPACTION.'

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
  if (options.purpose !== 'compaction') {
    return { changed: false, reason: 'not-compaction' }
  }
  const index = compactionInstructionIndex(options.messages)
  if (index === undefined) return { changed: false, reason: 'no-compaction-instruction' }
  const message = options.messages[index]
  if (message === undefined) return { changed: false, reason: 'no-compaction-instruction' }
  const text = textOf(message)
  if (text === undefined) return { changed: false, reason: 'instruction-is-not-text-only' }

  let replacement: string
  if (policy.mode === 'instruction') {
    // 新格式保留上游的完整信息契约；显式自定义文本仍按原约定整条覆盖。
    replacement = isCheckpointInstruction(text) && policy.instruction === ZH_COMPACTION_INSTRUCTION
      ? withLanguageRule(text, ZH_LANGUAGE_RULE)
      : policy.instruction
  } else {
    if (!ENGLISH_LANGUAGE_RULE.test(text) && !isCheckpointInstruction(text)) {
      return { changed: false, reason: 'language-rule-not-found' }
    }
    replacement = withLanguageRule(text, policy.rule)
  }
  if (replacement === text) {
    return { changed: false, reason: 'already-localized' }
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
 * 只识别最后一条消息；历史中的压缩指令片段不参与改写。
 * @param messages - 请求的完整消息列表。
 * @returns 命中的下标；没有命中时返回 `undefined`。
 */
export function compactionInstructionIndex(messages: readonly RequestMessage[]): number | undefined {
  const index = messages.length - 1
  const message = messages[index]
  if (message === undefined || message.role !== 'user') {
    return undefined
  }
  const text = textOf(message)
  if (text === undefined) {
    return undefined
  }
  if (isCheckpointInstruction(text) || INSTRUCTION_MARKERS.some(marker => text.includes(marker))) {
    return index
  }
  return undefined
}

/** 当前格式只接受上游开头，避免把正文里的引用当作指令。 */
function isCheckpointInstruction(text: string): boolean {
  return text.startsWith(CHECKPOINT_MARKER)
}

/** 替换旧英文规则；当前格式没有该行时追加一次，保留其它原文。 */
function withLanguageRule(text: string, rule: string): string {
  const line = '- ' + rule
  if (ENGLISH_LANGUAGE_RULE.test(text)) {
    return text.replace(ENGLISH_LANGUAGE_RULE, () => line)
  }
  const boundedText = '\n' + text + '\n'
  const boundedRule = '\n' + line + '\n'
  if (boundedText.includes(boundedRule)) {
    return text
  }
  return text + '\n\n' + line
}

/** 仅当消息内容全是文本块时返回其拼接文本，否则返回 `undefined`。 */
function textOf(message: RequestMessage): string | undefined {
  if (!message.content.every(block => block.type === 'text')) return undefined
  return message.content
    .map(block => (block.type === 'text' ? block.text : ''))
    .join('\n')
}
