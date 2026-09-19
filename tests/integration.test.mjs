// 集成测试：在真实 Cordis 上下文与真实 LlmRuntime 的调用路径上驱动插件，
// 断言「适配器最终收到的请求」是中文指令，而不是只断言内部函数返回值。
// 需要先 npm run link-dsh 把 DSH 检出链接进来；未链接时整组跳过。
import assert from 'node:assert/strict'
import test from 'node:test'

let Context, LlmRuntime, LlmAdapter, apply
let unavailable
try {
  ({ Context } = await import('@deepseek-ai/cordis'))
  const llm = await import('@deepseek-ai/dsh-llm')
  LlmRuntime = llm.default
  LlmAdapter = llm.LlmAdapter
  ;({ apply } = await import('../lib/index.js'))
} catch (error) {
  unavailable = '未链接 DSH 检出（先跑 npm run link-dsh）：' + (error instanceof Error ? error.message : String(error))
}

/** 记录它实际收到的请求，并以一个最小流作为应答。 */
class RecordingAdapter extends LlmAdapter {
  lastOptions

  async * stream(options) {
    this.lastOptions = options
    yield { type: 'text-delta', index: 0, text: '已压缩' }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

/** 造一条压缩请求；`purpose` 传 undefined 即模拟普通对话请求。 */
function request(purpose) {
  return {
    provider: 'test',
    model: 'test-model',
    ...(purpose === undefined ? {} : { purpose }),
    messages: [
      { id: 's', role: 'system', content: [{ type: 'text', text: 'sys' }], source: { kind: 'plugin', plugin: 't' } },
      { id: 'u', role: 'user', content: [{ type: 'text', text: 'You are now acting as a compaction engine for this AI coding assistant.' }], source: { kind: 'plugin', plugin: 'dsh-compaction-basic' } },
    ],
  }
}

/** 起一个真实 Cordis 上下文：LlmRuntime + 记录适配器 + 本插件。 */
async function harness(config = {}) {
  const ctx = new Context()
  await ctx.plugin(LlmRuntime)
  const adapter = new RecordingAdapter()
  ctx.llm.registerAdapter(['test'], adapter)
  apply(ctx, config)
  return { ctx, adapter }
}

/** 消费一条请求的完整流。 */
async function drain(stream) {
  for await (const _chunk of stream) { /* 只要它跑完 */ }
}

test('集成: 真实 LlmRuntime 路径上，压缩请求到达适配器时已是中文指令', { skip: unavailable }, async () => {
  const { ctx, adapter } = await harness()
  await drain(ctx.llm.stream(request('compaction')))

  const text = adapter.lastOptions.messages.at(-1).content[0].text
  assert.match(text, /## 主要请求与意图/)
  assert.match(text, /中文工程技术文体/)
  assert.doesNotMatch(text, /Write concise English engineering prose/)
  assert.equal(adapter.lastOptions.messages[0].content[0].text, 'sys', '系统提示不受影响')
  assert.equal(adapter.lastOptions.purpose, 'compaction')
})

test('集成: 普通对话请求在真实路径上逐字不变', { skip: unavailable }, async () => {
  const { ctx, adapter } = await harness()
  const options = request(undefined)
  const before = JSON.stringify(options.messages)
  await drain(ctx.llm.stream(options))
  assert.equal(JSON.stringify(adapter.lastOptions.messages), before)
})

test('集成: prepend 让本地化先于后装的监听器执行', { skip: unavailable }, async () => {
  const { ctx, adapter } = await harness()
  const order = []
  let textSeenByLater = ''

  // 后注册的监听器排在 prepend 之后，应当已经看到中文指令。
  ctx.on('llm/stream', (options, next) => {
    order.push('later')
    textSeenByLater = options.messages.at(-1).content[0].text
    return next()
  })

  await drain(ctx.llm.stream(request('compaction')))
  assert.deepEqual(order, ['later'])
  assert.match(textSeenByLater, /## 主要请求与意图/)
  assert.match(adapter.lastOptions.messages.at(-1).content[0].text, /## 主要请求与意图/)
})

test('集成: rule 模式在真实路径上只替换语言规则行', { skip: unavailable }, async () => {
  const { ctx, adapter } = await harness({ mode: 'rule' })
  const options = request('compaction')
  options.messages.at(-1).content[0].text += '\n\nRules:\n- Write concise English engineering prose. Preserve exact file paths.'
  await drain(ctx.llm.stream(options))

  const text = adapter.lastOptions.messages.at(-1).content[0].text
  assert.ok(text.includes('You are now acting as a compaction engine'), '其余指令保留')
  assert.ok(text.includes('用简洁的中文工程技术文体书写。'))
  assert.ok(!text.includes('Write concise English engineering prose'))
})
