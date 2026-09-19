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
import type { GenerateOptions, Message } from '@deepseek-ai/dsh-llm';
/** 本地化模式：整条替换，或只替换语言规则行。 */
export type LocalizeMode = 'instruction' | 'rule';
/** 插件配置（全部字段都有默认值）。 */
export interface CompactionZhConfig {
    /** 关掉即不安装监听器。 */
    readonly enabled: boolean;
    /** `instruction` 整条替换；`rule` 只替换上游那条英文语言规则。 */
    readonly mode: LocalizeMode;
    /** `instruction` 模式使用的完整指令文本。 */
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
 * 从消息列表末尾找出压缩指令消息的位置。
 * @param messages - 请求的完整消息列表。
 * @returns 命中的下标；没有命中时返回 `undefined`。
 */
export declare function compactionInstructionIndex(messages: readonly Message[]): number | undefined;
