/**
 * 中文压缩指令模板。
 *
 * 八节模板用于旧版 DSH 压缩提示，保留原有结构与精确字面量要求。
 * 当前 CONTEXT CHECKPOINT COMPACTION 格式保留上游提示，只补充中文语言规则；
 * 自定义 instruction 仍整体覆盖提示。
 *
 * @module dsh-compaction-zh/instruction
 */
/** 旧格式的完整中文模板，同时作为配置中的内置 instruction 值。 */
export declare const ZH_COMPACTION_INSTRUCTION: string;
/** 中文语言规则：替换旧英文规则，或在当前上游提示后补充。 */
export declare const ZH_LANGUAGE_RULE = "\u7528\u7B80\u6D01\u7684\u4E2D\u6587\u5DE5\u7A0B\u6280\u672F\u6587\u4F53\u4E66\u5199\u3002\u9010\u5B57\u4FDD\u7559\u7CBE\u786E\u7684\u6587\u4EF6\u8DEF\u5F84\u3001\u547D\u4EE4\u3001\u9519\u8BEF\u539F\u6587\u3001\u6807\u8BC6\u7B26\u3001\u6570\u503C\u3001\u51FD\u6570\u7B7E\u540D\u548C\u8BED\u6CD5\u7247\u6BB5\u3002";
