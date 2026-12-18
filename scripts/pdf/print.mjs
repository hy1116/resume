// 크롬 DevTools 프로토콜로 페이지를 열어 PDF로 저장한다. scripts/make-pdf.sh 가 실행한다.
// 사용법: node print.mjs <debugPort> <outDir> <origin> <publicOrigin> <key> name=path ...
//   origin: 임시로 띄운 서버, publicOrigin: PDF 속 링크가 가리킬 공개 사이트, key: 잠긴 페이지를 여는 키
import { writeFileSync } from 'node:fs'

const [port, outDir, origin, publicOrigin, key, ...jobs] = process.argv.slice(2)

const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json()
const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((r) => ws.addEventListener('open', r, { once: true }))

let id = 0
const pending = new Map()
const listeners = []
ws.addEventListener('message', (e) => {
  const msg = JSON.parse(e.data)
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id)
    pending.delete(msg.id)
    msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result)
  } else if (msg.method) {
    listeners.filter((l) => l.method === msg.method).forEach((l) => l.fn(msg.params))
  }
})
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const i = ++id
    pending.set(i, { resolve, reject })
    ws.send(JSON.stringify({ id: i, method, params }))
  })
const once = (method) =>
  new Promise((resolve) => {
    const l = { method, fn: (p) => { listeners.splice(listeners.indexOf(l), 1); resolve(p) } }
    listeners.push(l)
  })

async function go(url) {
  const loaded = once('Page.loadEventFired')
  await send('Page.navigate', { url })
  await loaded
  // 글꼴과 지연 로딩 이미지, 상태 배지(fetch)를 기다린다
  await send('Runtime.evaluate', {
    expression: `(async () => {
      document.querySelectorAll('img[loading="lazy"]').forEach(i => i.loading = 'eager');
      await document.fonts.ready;
      await Promise.all([...document.images].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r })));
      await new Promise(r => setTimeout(r, 1500));
    })()`,
    awaitPromise: true,
  })
}

await send('Page.enable')
await go(`${origin}/?key=${encodeURIComponent(key)}`) // 잠긴 페이지 열기(세션 쿠키)

for (const job of jobs) {
  const [name, path] = job.split('=')
  await go(origin + path)
  // PDF 안의 링크가 임시 서버가 아니라 공개 사이트를 가리키게 한다
  await send('Runtime.evaluate', {
    expression: `document.querySelectorAll('a[href^="/"]').forEach(a => a.href = ${JSON.stringify(publicOrigin)} + a.getAttribute('href'))`,
  })
  // PDF 전용: 바닥글과 실시간 상태 배지는 빼고, 카드·이미지·제목이 페이지 경계에서 갈라지지 않게 한다
  await send('Runtime.evaluate', {
    expression: `(() => { const s = document.createElement('style'); s.textContent = \`
      .footer-line, .status-badge, .detail-back-link { display: none !important; }
      .portfolio-card-lg, .strength-item, .cert-card, .tech-category, .project-header, img, .portfolio-card-thumb { break-inside: avoid; }
      h2, .project-header, .company-header, .tech-title { break-after: avoid; }
    \`; document.head.appendChild(s) })()`,
  })
  const { data } = await send('Page.printToPDF', {
    printBackground: true,
    preferCSSPageSize: true,
    paperWidth: 8.27,
    paperHeight: 11.69,
  })
  writeFileSync(`${outDir}/${name}.pdf`, Buffer.from(data, 'base64'))
  console.log(`saved ${name}.pdf`)
}
ws.close()
