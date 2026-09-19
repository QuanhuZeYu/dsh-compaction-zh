/**
 * dsh-compaction-zh —— 把 DSH 的压缩检查点变成中文，且不修改 harness 源码。
 *
 * 背景：`dsh-compaction-basic` 把压缩指令硬编码为英文（要求输出 English
 * engineering prose），而压缩检查点会成为后续请求的持久前缀，所以它直接决定
 * 检查点的语言。上游没有提供指令注入口，因此本插件走运行时注入：
 *
 *   监听 `llm/stream`（`global` + `prepend`），只处理
 *   `options.purpose === 'compaction'` 的辅助调用，把排在最后的压缩指令
 *   消息替换成中文版本，然后把同一个请求交给下游。
 *
 * 前缀（system、tools、历史消息）字节不变，因此 provider 的前缀缓存复用不受
 * 影响；对话请求（`purpose` 未设置）完全不被触碰。识别不确定、请求被冻结、
 * 或任何异常时都原样放行，压缩功能绝不因本插件中断。
 *
 * @module dsh-compaction-zh
 */

import type { Context } from '@deepseek-ai/cordis'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import { localizeCompactionRequest, resolveConfig, type CompactionZhConfig } from './localize.js'

/** 插件 fiber 名，与 cordis.patch.yml 里的 id 一致。 */
export const name = 'llm-compaction-zh'

/** 拦 `llm/stream` 需要 llm 服务在册。 */
export const inject = ['llm']

/** 取错误文本。 */
function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * 安装压缩指令本地化。
 * @param ctx - 插件上下文。
 * @param config - 来自组合层的原始配置。
 */
export function apply(ctx: Context, config: Partial<CompactionZhConfig> = {}): void {
  const log = ctx.logger

  let policy: CompactionZhConfig
  try {
    policy = resolveConfig(config as Record<string, unknown>)
  } catch (error) {
    // 配置写错就整个不装：半生效的本地化比没有本地化更难排查。
    log.warn('compaction-zh: refused to start, ' + message(error))
    return
  }

  if (!policy.enabled) {
    log.info('compaction-zh: disabled, no listener installed')
    return
  }

  ctx.on('llm/stream', (
    options: GenerateOptions,
    next: () => AsyncIterable<StreamChunk>,
  ): AsyncIterable<StreamChunk> => {
    if (options.purpose !== 'compaction') return next()
    try {
      const outcome = localizeCompactionRequest(options, policy)
      if (outcome.changed) {
        if (policy.debug) log.debug('compaction-zh: localized by ' + outcome.mode)
      } else if (policy.debug) {
        log.debug('compaction-zh: skipped: ' + outcome.reason)
      }
    } catch (error) {
      // 最后一道保险：宁可检查点是英文，也不能让压缩失败。
      log.warn('compaction-zh: rewrite failed, forwarding the original request, ' + message(error))
    }
    return next()
  }, { global: true, prepend: true })

  log.info('compaction-zh: active, mode=' + policy.mode)
}
