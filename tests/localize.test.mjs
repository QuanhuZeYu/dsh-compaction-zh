// 单元测试直接跑编译产物：只依赖 lib/localize.js 与 lib/instruction.js，不需要起宿主。
import assert from 'node:assert/strict'
import test from 'node:test'

import { ZH_COMPACTION_INSTRUCTION, ZH_LANGUAGE_RULE } from '../lib/instruction.js'
import { compactionInstructionIndex, localizeCompactionRequest, resolveConfig } from '../lib/localize.js'

/** 上游英文指令的可辨识片段（含那条英文语言规则行）。 */
const UPSTREAM_INSTRUCTION = [
  'You are now acting as a compaction engine for this AI coding assistant. Condense the conversation ABOVE into a structured checkpoint that lets another model resume the work with no loss of essential context.',
  '',
  '## Primary Request and Intent',
  '- [the user\'s original and evolving goals; quote verbatim where the exact wording matters]',
  '',
  'Rules:',
  '- Write concise English engineering prose. Preserve exact file paths, commands, error strings, identifiers, numeric values, function signatures, and syntax fragments.',
  '- Capture user feedback and explicit instructions faithfully, especially corrections.',
].join('\n')

/** 造一条冻结语义的文本消息（与 harness 的 createUserMessage 形态一致）。 */
function textMessage(id, role, text) {
  return { id, role, content: [{ type: 'text', text }], source: { kind: 'plugin', plugin: 'test' } }
}

/** 造一条压缩辅助请求。 */
function compactionRequest(overrides = {}) {
  return {
    provider: 'deepseek',
    model: 'deepseek-chat',
    purpose: 'compaction',
    messages: [
      textMessage('sys', 'system', 'you are a coding agent'),
      textMessage('u1', 'user', '帮我把这个仓库的 lint 修一下'),
      textMessage('a1', 'assistant', '好的，先看配置'),
      textMessage('u2', 'user', UPSTREAM_INSTRUCTION),
    ],
    ...overrides,
  }
}

test('config: 缺省全部补齐', () => {
  assert.deepEqual(resolveConfig(), {
    enabled: true, mode: 'instruction', instruction: ZH_COMPACTION_INSTRUCTION, rule: ZH_LANGUAGE_RULE, debug: false,
  })
})

test('config: 拼错的键直接拒绝而不是忽略', () => {
  assert.throws(() => resolveConfig({ enabled: true, lang: 'zh' }), /unknown config key\(s\): lang/)
})

test('config: 类型与取值不符一律拒绝', () => {
  assert.throws(() => resolveConfig({ enabled: 'yes' }), /enabled must be a boolean/)
  assert.throws(() => resolveConfig({ mode: 'full' }), /mode must be 'instruction' or 'rule'/)
  assert.throws(() => resolveConfig({ instruction: '   ' }), /instruction must be a non-empty string/)
  assert.throws(() => resolveConfig({ rule: 42 }), /rule must be a non-empty string/)
  assert.throws(() => resolveConfig({ debug: 1 }), /debug must be a boolean/)
})

test('识别: 只有像压缩指令的消息才会被认出来', () => {
  const messages = compactionRequest().messages
  assert.equal(compactionInstructionIndex(messages), 3)
  assert.equal(compactionInstructionIndex([textMessage('u', 'user', '普通提问')]), undefined)
  assert.equal(compactionInstructionIndex([]), undefined)
  assert.equal(
    compactionInstructionIndex([{ id: 'img', role: 'user', content: [{ type: 'image', attachment: { kind: 'file', path: 'a.png' } }], source: { kind: 'plugin', plugin: 't' } }]),
    undefined,
    '含非文本块的消息不参与识别',
  )
})

test('instruction 模式: 尾随指令换成中文，前缀与调用方对象不被改动', () => {
  const options = compactionRequest()
  const originalMessages = options.messages
  const originalLast = options.messages[3]

  const outcome = localizeCompactionRequest(options, resolveConfig())

  assert.deepEqual(outcome, { changed: true, mode: 'instruction' })
  assert.notEqual(options.messages, originalMessages, '要换新数组而不是就地改数组')
  assert.equal(options.messages[0], originalMessages[0], '系统消息对象必须原样保留')
  assert.equal(options.messages[3].content[0].text, ZH_COMPACTION_INSTRUCTION)
  assert.equal(options.messages[3].source, originalLast.source, '消息身份与来源必须保留')
  assert.equal(options.messages[3].id, originalLast.id)
  assert.equal(originalLast.content[0].text, UPSTREAM_INSTRUCTION, '原消息对象不能被改写')
})

test('instruction 模式: tools 与其它请求字段保持原样', () => {
  const tools = [{ name: 'bash', description: 'run', parameters: {} }]
  const options = compactionRequest({ tools, maxTokens: 8192, sessionId: 'sess-1' })
  localizeCompactionRequest(options, resolveConfig())
  assert.equal(options.tools, tools)
  assert.equal(options.maxTokens, 8192)
  assert.equal(options.sessionId, 'sess-1')
  assert.equal(options.purpose, 'compaction')
})

test('instruction 模式: 自定义指令可整体覆盖', () => {
  const options = compactionRequest()
  localizeCompactionRequest(options, resolveConfig({ instruction: '只输出中文要点。' }))
  assert.equal(options.messages[3].content[0].text, '只输出中文要点。')
})

test('rule 模式: 只替换英文语言规则那一行，其余指令逐字保留', () => {
  const options = compactionRequest()
  const outcome = localizeCompactionRequest(options, resolveConfig({ mode: 'rule' }))

  assert.deepEqual(outcome, { changed: true, mode: 'rule' })
  const after = options.messages[3].content[0].text
  assert.ok(after.includes('- ' + ZH_LANGUAGE_RULE))
  assert.ok(!after.includes('Write concise English engineering prose'))
  assert.ok(after.includes('## Primary Request and Intent'), '结构小节保持英文原样')
  assert.ok(after.includes('Capture user feedback and explicit instructions faithfully'), '其它规则逐字保留')
  assert.equal(after.split('\n').length, UPSTREAM_INSTRUCTION.split('\n').length, '行数不变')
})

test('rule 模式: 找不到英文语言规则时原样放行', () => {
  const options = compactionRequest({
    messages: [textMessage('u1', 'user', 'acting as a compaction engine but with no language rule')],
  })
  assert.deepEqual(
    localizeCompactionRequest(options, resolveConfig({ mode: 'rule' })),
    { changed: false, reason: 'language-rule-not-found' },
  )
})

test('放行: 没有压缩指令时不改任何东西', () => {
  const options = { provider: 'p', model: 'm', purpose: 'compaction', messages: [textMessage('u', 'user', '你好')] }
  const before = JSON.stringify(options)
  assert.deepEqual(localizeCompactionRequest(options, resolveConfig()), { changed: false, reason: 'no-compaction-instruction' })
  assert.equal(JSON.stringify(options), before)
})

test('放行: 请求被冻结时不抛错，也不改内容', () => {
  const options = Object.freeze(compactionRequest())
  const last = options.messages[3].content[0].text
  assert.deepEqual(localizeCompactionRequest(options, resolveConfig()), { changed: false, reason: 'frozen-options' })
  assert.equal(options.messages[3].content[0].text, last)
})
