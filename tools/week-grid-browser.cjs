// From the repo root with puppeteer-core on the Node resolution path and CHROME_PATH set:
// node tools/week-grid-browser.cjs
const assert = require('node:assert/strict');
const { build } = require('esbuild');
const puppeteer = require('puppeteer-core');

async function check() {
  const options = { bundle: true, write: false };
  const css = await build({ ...options, entryPoints: ['src/index.css'], external: ['*.woff2', '*.png', '*.svg'] });
  const js = await build({
    ...options, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{
      name: 'offline-day-names',
      setup(builder) {
        builder.onResolve({ filter: /lib\/cache$/ }, () => ({ path: 'day', namespace: 'fixture' }));
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
          contents: "export const dayLabel = n => '월화수목금토일'[n-1]",
        }));
      },
    }],
    stdin: { loader: 'jsx', resolveDir: process.cwd(), contents: `
      import { createRoot } from 'react-dom/client'
      import { MemoryRouter } from 'react-router-dom'
      import Grid from './src/components/TimetableGrid.jsx'
      const root = createRoot(document.querySelector('main'))
      const periods = [{no:1,startTime:'08:00',endTime:'08:50'}, {no:10,startTime:'10:00',endTime:'10:50'}]
      const mine = [1,2,3,4,5].map(dayOfWeek => ({
        courseCode:'demo'+dayOfWeek, courseName:dayOfWeek===3?'TestWithoutSpaces':'자료구조알고리즘',
        times:periods.map(({no})=>({dayOfWeek,startPeriod:no,endPeriod:no,room:'R'+no})),
      }))
      window.week = overlap => {
        const customs = [{id:'x',title:'테스트일정',day:2,startMin:540,endMin:585,room:'X'}]
        if (overlap) customs.push({id:'y',title:'두번째',day:1,startMin:490,endMin:520})
        root.render(<MemoryRouter><div className="app"><div className="page home">
          <div className="home-body"><section className="card home-tt"><div className="home-tt-body">
            <Grid periods={periods} mine={mine} customClasses={customs} />
          </div></section></div>
        </div></div></MemoryRouter>)
      }
    ` },
  });
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH, headless: true,
    args: ['--disable-background-networking', '--disable-sync', '--host-resolver-rules=MAP * ~NOTFOUND'] });
  try {
    const page = await browser.newPage();
    await page.setBypassServiceWorker(true);
    await page.setCacheEnabled(false);
    await page.setRequestInterception(true);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => {
      if (request.url() === 'https://week.invalid/' && request.method() === 'GET') {
        return request.respond({ status:200, contentType:'text/html', body:'<!doctype html><meta charset="utf-8"><main></main>' });
      }
      if (request.url() !== 'https://week.invalid/favicon.ico') errors.push('unexpected request');
      return request.abort();
    });
    await page.goto('https://week.invalid/');
    await page.addStyleTag({ content:css.outputFiles[0].text });
    await page.addScriptTag({ content:js.outputFiles[0].text });
    const offset = () => page.$eval('.tt-wrap', el => el.scrollLeft);
    const inView = () => page.evaluate(() => {
      const cell = document.activeElement.getBoundingClientRect();
      return document.activeElement.classList.contains('tt-cell')
        && cell.left >= document.querySelector('.tt-corner').getBoundingClientRect().right - 1
        && cell.right <= document.querySelector('.tt-wrap').getBoundingClientRect().right + 1;
    });
    for (const [width, size, multi] of [
      [320,100,false], [320,100,true], [360,100,false], [390,100,false],
      [320,200,false], [390,200,true], [768,200,false], [390,100,true],
    ]) {
      await page.setViewport({ width, height:850 });
      await page.evaluate((size, multi) => {
        document.documentElement.style.fontSize = size + '%';
        window.week(multi);
      }, size, multi);
      await page.waitForFunction(multi => document.querySelector('.tt-wrap') &&
        !!document.querySelector('.tt-multi') === multi, {timeout:4000}, multi);
      await page.waitForFunction(() => {
        const el = document.querySelector('.tt-wrap');
        return (el.tabIndex === 0) === (el.scrollWidth > el.clientWidth);
      }, {timeout:4000});
      const stats = await page.evaluate(() => {
        const wrap = document.querySelector('.tt-wrap');
        wrap.scrollLeft = 0;
        const box = selector => document.querySelector(selector).getBoundingClientRect();
        const times = [...wrap.querySelectorAll('th[scope=row]')];
        const tops = times.map(t => t.querySelector('.tt-h').getBoundingClientRect().top - t.getBoundingClientRect().top);
        return {
          pageWidth:document.documentElement.scrollWidth, overflow:wrap.scrollWidth - wrap.clientWidth,
          columns:wrap.querySelectorAll('th[scope=col]').length, rows:times.length,
          align:Math.max(...tops)-Math.min(...tops), spill:times.some(t => t.scrollWidth > t.clientWidth),
          cell:box('.tt-cell').width, overlap:box('.tt-custom-tag').bottom > box('.tt-cell-custom .tt-course').top,
          clipped:[...wrap.querySelectorAll('.tt-course')].some(c => c.scrollWidth > c.clientWidth + 1 ||
            c.clientHeight < parseFloat(getComputedStyle(c).lineHeight) - 1),
        };
      });
      assert.equal(stats.pageWidth,width);
      assert.equal(stats.columns,5);
      assert.ok(stats.rows >= 3 && stats.align < 1 && !stats.spill);
      assert.ok(stats.cell >= 48 && !stats.overlap && !stats.clipped);
      if (size === 100) assert.equal(stats.overflow,0);
      else {
        assert.ok(stats.overflow > 0);
        await page.focus('.tt-wrap');
        await page.keyboard.press('ArrowRight');
        assert.ok(await offset() > 0);
        await page.keyboard.press('ArrowLeft');
        assert.equal(await offset(),0);
        await page.keyboard.press('End');
        assert.ok(await offset() >= stats.overflow - 1);
        assert.ok(await page.$eval('.tt-wrap', w => Math.abs(w.getBoundingClientRect().left -
          w.querySelector('.tt-hour').getBoundingClientRect().left) <= 3));
        await page.keyboard.press('Home');
        assert.equal(await offset(),0);
        for (let j=0; j<5; j++) { await page.keyboard.press('Tab'); assert.ok(await inView()); }
        await page.keyboard.down('Shift');
        for (let j=0; j<4; j++) { await page.keyboard.press('Tab'); assert.ok(await inView()); }
        await page.keyboard.up('Shift');
      }
      console.log('PASS', width, size, multi, stats.cell, stats.align);
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}
check().catch(error => { console.error(error.message); process.exitCode=1; });
