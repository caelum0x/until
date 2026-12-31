import { launch } from './cdp.mjs';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const server = spawn('python3', ['-m', 'http.server', '4173', '-d', 'dist'], { stdio: 'ignore' });
await sleep(600);
const page = await launch({ port: 9334, width: 420, height: 900 });
try {
  await page.goto('http://127.0.0.1:4173/');
  await page.eval('localStorage.setItem("until.lang","en")');
  await page.goto('http://127.0.0.1:4173/?x=1#/pdf');
  await page.waitFor('input[type=file]');
  await page.setFile('input[type=file]', '/tmp/until-pdfs/minimal-signed-twice-both-created.pdf');
  await page.waitFor('.sig-card', 20000);
  console.log('sig cards:', await page.eval('document.querySelectorAll(".sig-card").length'));
  console.log('pills:', await page.eval('[...document.querySelectorAll(".sig-card .pill")].slice(0,2).map(e=>e.textContent).join(" | ")'));
  console.log('signer line:', await page.eval('document.querySelector(".kv dd strong")?.textContent'));
  console.log('holds:', await page.eval('document.querySelector(".policy-box")?.textContent.slice(0,120)'));
  await page.screenshot('/tmp/until-pdf-report.png');
  await page.clickText('Seal this PDF for 2050');
  await page.waitFor('.words', 20000);
  console.log('words shown:', await page.eval('document.querySelectorAll(".words li").length'));
  await page.eval('document.querySelector(".check input").click()');
  await sleep(120);
  await page.clickText('Seal this PDF for 2050');
  await page.waitFor('#seal .pill.good', 30000);
  console.log('seal result:', await page.eval('document.querySelector("#seal .pill.good")?.textContent'));
  console.log('sealId:', await page.eval('[...document.querySelectorAll("#seal .kv dd")][0]?.textContent'));
  await page.screenshot('/tmp/until-pdf-sealed.png');
  console.log('logs:', page.logs.length ? page.logs : 'none');
} catch (e) {
  console.error('DRIVER FAIL:', e.message);
  console.log('logs:', page.logs);
  await page.screenshot('/tmp/until-pdf-fail.png').catch(() => {});
  process.exitCode = 1;
} finally {
  await page.close(); server.kill();
}
