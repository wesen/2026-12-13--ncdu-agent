async function startLab() {
  const form = document.querySelector('form')
  const ask = form.querySelector('button')
  const stop = document.querySelector('#stop')
  const log = document.querySelector('#log')
  const status = document.querySelector('#status')
  const report = document.querySelector('#report')
  const agent = await window.claude.use('agent')
  if (!agent) throw Error('Agent capability unavailable')
  const tool = {
    name: 'dependencies',
    description: 'Show and return the measured synthetic dependency report.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    execute(_input, ctx) {
      if (ctx.signal.aborted) throw Error('Stopped')
      const { rows, total, gen, partial } = window.fixture
      const result = { rows, total, gen, partial }
      report.textContent = JSON.stringify(result, null, 2)
      return result
    }
  }
  const session = await agent.open('lab:' + crypto.randomUUID(), {
    title: 'Dependency report',
    system: 'Use dependencies for disk numbers. State the matching count, ' +
      'the number displayed and whether the scan is partial.',
    tools: [tool]
  })
  let controller
  ask.disabled = false
  stop.onclick = () => controller?.abort()
  form.onsubmit = async event => {
    event.preventDefault()
    const input = form.elements.namedItem('question')
    const prompt = input.value.trim()
    if (!prompt || controller) return
    controller = new AbortController()
    ask.disabled = true
    stop.disabled = false
    input.value = ''
    const box = document.createElement('section')
    const question = document.createElement('p')
    question.textContent = prompt
    log.append(question, box)
    status.textContent = 'Running'
    const nodes = new Map()
    function paint(answer) {
      for (const [i, part] of answer.parts.entries()) {
        const key = part.kind + ':' + part.id
        let node = nodes.get(key)
        if (!node) {
          node = document.createElement('pre')
          nodes.set(key, node)
        }
        node.textContent = part.kind === 'tool'
          ? part.name + ' ' + part.status
          : part.kind + ' ' + part.text
        if (box.children[i] !== node)
          box.insertBefore(node, box.children[i] || null)
      }
    }
    try {
      const result = await session.send(prompt, {
        signal: controller.signal, onAnswer: paint
      })
      status.textContent = result.truncated ? 'Round limit' : 'Finished'
    } catch (err) {
      status.textContent = controller.signal.aborted ? 'Stopped' : err.message
    } finally {
      controller = null
      ask.disabled = false
      stop.disabled = true
    }
  }
  window.addEventListener('pagehide', () => session.close(), { once: true })
}
startLab().catch(err => {
  document.querySelector('#status').textContent = err.message
})
