/**
 * 中文压缩指令模板。
 *
 * 模板与 DSH 上游（`dsh-compaction-basic` 的 `COMPACTION_INSTRUCTION`）保持同构：
 * 同样的八个小节、同样的输出契约、同样要求逐字保留精确字面量。差别只有两处：
 * 小节标题与说明用中文，语言规则要求中文工程技术文体。上游那条英文语言规则
 * 与本模板互斥，因此按 `instruction` 模式整条替换，不会给模型留下互相冲突的指令。
 *
 * @module dsh-compaction-zh/instruction
 */
/** 整条中文压缩指令：压缩辅助调用的最后一条 user 消息。 */
export declare const ZH_COMPACTION_INSTRUCTION: string;
/** `rule` 模式使用的语言规则行（替换上游那条英文规则，其余指令保持原样）。 */
export declare const ZH_LANGUAGE_RULE = "\u7528\u7B80\u6D01\u7684\u4E2D\u6587\u5DE5\u7A0B\u6280\u672F\u6587\u4F53\u4E66\u5199\u3002\u9010\u5B57\u4FDD\u7559\u7CBE\u786E\u7684\u6587\u4EF6\u8DEF\u5F84\u3001\u547D\u4EE4\u3001\u9519\u8BEF\u539F\u6587\u3001\u6807\u8BC6\u7B26\u3001\u6570\u503C\u3001\u51FD\u6570\u7B7E\u540D\u548C\u8BED\u6CD5\u7247\u6BB5\u3002";
