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

// PDF 전용 스타일: 바닥글과 실시간 상태 배지는 빼고, 화면용 넓은 여백을 줄이고,
// 카드·이미지·제목이 페이지 경계에서 갈라지지 않게 한다. 긴 프로젝트 항목은 통째로 다음 장으로 넘기지 않는다(빈 공간이 생긴다).
const PRINT_CSS = `
  @page { margin: 14mm 16mm; }
  .footer-line, .status-badge, .detail-back-link { display: none !important; }
  header { margin-bottom: 24px !important; }
  section { margin-bottom: 26px !important; }
  h2 { margin-bottom: 12px !important; }
  .content p { margin-bottom: 8px !important; }
  .project-item { margin-bottom: 16px !important; padding-bottom: 14px !important; break-inside: auto !important; page-break-inside: auto !important; }
  .portfolio-card-lg, .strength-item, .cert-card, .tech-category, .project-header, img, .portfolio-card-thumb { break-inside: avoid; }
  h2, .project-header, .company-header, .tech-title { break-after: avoid; }
`

// 포트폴리오 요약: 이미지와 버튼 대신 한 줄 설명과 링크 주소만 남긴다(이력서 끝에 붙인다)
const SUMMARY_CSS = `
  header { margin-bottom: 16px !important; }
  header .name { font-size: 22px !important; }
  .portfolio-row { margin-bottom: 16px !important; break-inside: avoid; }
  .portfolio-row h2 { font-size: 16px !important; margin-bottom: 8px !important; }
  .portfolio-card-lg { background: none !important; border: none !important; padding: 0 !important; }
  .portfolio-card-desc { margin-bottom: 6px !important; font-size: 13.5px !important; color: var(--text-main) !important; }
  .pf-links { list-style: none; padding: 0; margin: 0; font-size: 12.5px; color: var(--text-light); line-height: 1.7; }
  .pf-links a { color: var(--accent-color); text-decoration: none; }
`
const SUMMARY_JS = `(() => {
  document.querySelectorAll('.portfolio-card-thumb').forEach(e => e.remove());
  document.querySelectorAll('.portfolio-card-links').forEach(box => {
    const ul = document.createElement('ul');
    ul.className = 'pf-links';
    box.querySelectorAll('a').forEach(a => {
      const label = a.textContent.replace('↗', '').trim().replace(/^상세보기$/, '상세 설명').replace(/^사이트 바로가기$/, '사이트');
      const link = document.createElement('a');
      link.href = a.href;
      link.textContent = a.href.replace(/^https?:\\/\\//, '').replace(/\\/$/, '');
      const li = document.createElement('li');
      li.append(label + ': ', link);
      ul.append(li);
    });
    box.replaceWith(ul);
  });
})()`

const addStyle = (css) =>
  send('Runtime.evaluate', {
    expression: `(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s) })()`,
  })

for (const job of jobs) {
  // name=path 또는 name=path=summary
  const [name, path, mode] = job.split('=')
  await go(origin + path)
  // PDF 안의 링크가 임시 서버가 아니라 공개 사이트를 가리키게 한다
  await send('Runtime.evaluate', {
    expression: `document.querySelectorAll('a[href^="/"]').forEach(a => a.href = ${JSON.stringify(publicOrigin)} + a.getAttribute('href'))`,
  })
  await addStyle(PRINT_CSS)
  if (mode === 'summary') {
    await send('Runtime.evaluate', { expression: SUMMARY_JS })
    await addStyle(SUMMARY_CSS)
  }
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
