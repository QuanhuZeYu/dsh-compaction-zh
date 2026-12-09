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
import type { ContentBlock, GenerateOptions } from '@deepseek-ai/dsh-llm';
/** 同时接受历史消息和没有持久化身份的辅助请求消息。 */
type RequestMessage = {
    readonly role: string;
    readonly content: readonly ContentBlock[];
};
/** 本地化模式：适配默认指令，或只调整语言规则。 */
export type LocalizeMode = 'instruction' | 'rule';
/** 插件配置（全部字段都有默认值）。 */
export interface CompactionZhConfig {
    /** 关掉即不安装监听器。 */
    readonly enabled: boolean;
    /** `instruction` 适配默认指令或整条自定义替换；`rule` 替换或补充语言规则。 */
    readonly mode: LocalizeMode;
    /** 内置值兼容新旧格式；其它文本在 `instruction` 模式下整条替换。 */
    readonly instruction: string;
    /** `rule` 模式使用的语言规则行（不含前导 "- "）。 */
    readonly rule: string;
    /** 打开后把每次判定写进 debug 日志。 */
    readonly debug: boolean;
}
/** 一次改写的判定结果。`reason` 只用于日志，不改变行为。 */
export type LocalizeOutcome = {
    readonly changed: true;
    readonly mode: LocalizeMode;
} | {
    readonly changed: false;
    readonly reason: string;
};
/** 校验并补齐配置；配置写错就抛错，由调用方决定不安装。 */
export declare function resolveConfig(raw?: Record<string, unknown>): CompactionZhConfig;
/**
 * 原地改写一条压缩请求的尾随指令消息。
 *
 * 只替换消息对象与 `options.messages` 引用，不修改任何已有消息对象；
 * 无法改写时返回原因而不抛错，由调用方继续把原请求交给下游。
 * @param options - 即将进入适配器的请求（`purpose === 'compaction'` 时才会被调用）。
 * @param policy - 已校验的插件配置。
 * @returns 是否改写成功，以及失败原因。
 */
export declare function localizeCompactionRequest(options: GenerateOptions, policy: CompactionZhConfig): LocalizeOutcome;
/**
 * 只识别最后一条消息；历史中的压缩指令片段不参与改写。
 * @param messages - 请求的完整消息列表。
 * @returns 命中的下标；没有命中时返回 `undefined`。
 */
export declare function compactionInstructionIndex(messages: readonly RequestMessage[]): number | undefined;
export {};
