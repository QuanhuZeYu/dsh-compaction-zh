// 端到端：用最小假 ctx 驱动真实 apply()，模拟 `llm/stream` 瀑布，
// 检查下游拿到的请求确实被换成了中文指令，而不是只检查内部函数返回值。
import assert from 'node:assert/strict'
import test from 'node:test'

import { apply } from '../lib/index.js'

/** 造一个只实现本插件用到的成员的假上下文。 */
function fakeContext() {
  const listeners = []
  const lines = []
  const level = (kind) => (msg) => lines.push(kind + ': ' + msg)
  return {
    listeners,
    lines,
    logger: { info: level('info'), warn: level('warn'), debug: level('debug'), error: level('error') },
    on(event, handler, options) {
      listeners.push({ event, handler, options })
      return { dispose() {} }
    },
  }
}

/** 造一条压缩请求；`purpose` 传 undefined 即模拟普通对话请求。 */
function request(purpose) {
  return {
    provider: 'deepseek',
    model: 'deepseek-chat',
    ...(purpose === undefined ? {} : { purpose }),
    messages: [
      { id: 's', role: 'system', content: [{ type: 'text', text: 'sys' }], source: { kind: 'plugin', plugin: 't' } },
      { id: 'u', role: 'user', content: [{ type: 'text', text: 'You are now acting as a compaction engine for this AI coding assistant.' }], source: { kind: 'plugin', plugin: 'dsh-compaction-basic' } },
    ],
  }
}

/** 驱动一次瀑布：下游 `next()` 里取回它实际看到的请求。 */
function drive(handler, options) {
  let seen
  handler(options, () => {
    seen = options
    return (async function* () {})()
  })
  return seen
}

test('apply: 注册 global + prepend 的 llm/stream 监听器', () => {
  const ctx = fakeContext()
  apply(ctx, {})
  assert.equal(ctx.listeners.length, 1)
  assert.equal(ctx.listeners[0].event, 'llm/stream')
  assert.deepEqual(ctx.listeners[0].options, { global: true, prepend: true })
  assert.match(ctx.lines.join('\n'), /compaction-zh: active, mode=instruction/)
})

test('apply: 压缩请求的尾部指令被换成中文，前缀原样', () => {
  const ctx = fakeContext()
  apply(ctx, {})
  const options = request('compaction')
  const system = options.messages[0]
  const seen = drive(ctx.listeners[0].handler, options)

  assert.equal(seen, options, '瀑布下游必须收到同一个请求对象')
  assert.equal(seen.messages[0], system, '系统消息对象不能换')
  const text = seen.messages[1].content[0].text
  assert.match(text, /## 主要请求与意图/)
  assert.match(text, /中文工程技术文体/)
  assert.doesNotMatch(text, /Write concise English engineering prose/)
})

test('apply: 普通对话请求完全不被触碰', () => {
  const ctx = fakeContext()
  apply(ctx, {})
  const options = request(undefined)
  const before = JSON.stringify(options)
  const seen = drive(ctx.listeners[0].handler, options)
  assert.equal(JSON.stringify(seen), before)
})

test('apply: 识别不了压缩指令时放行，debug 打开才写日志', () => {
  const ctx = fakeContext()
  apply(ctx, { debug: true })
  const options = request('compaction')
  options.messages[1].content[0].text = '别的插件自己的指令'
  const seen = drive(ctx.listeners[0].handler, options)
  assert.equal(seen.messages[1].content[0].text, '别的插件自己的指令')
  assert.match(ctx.lines.join('\n'), /skipped: no-compaction-instruction/)
})

test('apply: rule 模式只动语言规则行', () => {
  const ctx = fakeContext()
  apply(ctx, { mode: 'rule' })
  const options = request('compaction')
  options.messages[1].content[0].text += '\n\nRules:\n- Write concise English engineering prose. Preserve exact file paths.'
  const seen = drive(ctx.listeners[0].handler, options)
  const text = seen.messages[1].content[0].text
  assert.ok(text.includes('## Primary Request and Intent') === false, '上游样本里没有这个标题')
  assert.ok(text.includes('You are now acting as a compaction engine'), '其余原文保留')
  assert.ok(text.includes('用简洁的中文工程技术文体书写。'))
  assert.ok(!text.includes('Write concise English engineering prose'))
})

test('apply: enabled=false 时不装监听器', () => {
  const ctx = fakeContext()
  apply(ctx, { enabled: false })
  assert.equal(ctx.listeners.length, 0)
  assert.match(ctx.lines.join('\n'), /disabled, no listener installed/)
})

test('apply: 配置写错时拒绝启动并给出原因', () => {
  const ctx = fakeContext()
  apply(ctx, { lang: 'zh' })
  assert.equal(ctx.listeners.length, 0)
  assert.match(ctx.lines.join('\n'), /refused to start, unknown config key\(s\): lang/)
})
