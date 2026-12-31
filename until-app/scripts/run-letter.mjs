import { launch } from './cdp.mjs';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const server = spawn('python3', ['-m', 'http.server', '4173', '-d', 'dist'], { stdio: 'ignore' });
await sleep(600);
const page = await launch({ port: 9333 });
try {
  await page.goto('http://127.0.0.1:4173/');
  await page.eval('localStorage.setItem("until.lang","en")');
  await page.goto('http://127.0.0.1:4173/');
  await page.waitFor('#letter-text');
  console.log('title:', await page.eval('document.querySelector("h1").textContent'));
  await page.type('#letter-text', 'Dear 2050,\nDid you keep the habit of asking why?\n\nSigned from a kitchen table in 2026.');
  await page.clickText('My child');
  await page.clickText('Sign this letter');
  await page.waitFor('.words', 15000);
  console.log('words shown:', await page.eval('document.querySelectorAll(".words li").length'));
  await page.eval('document.querySelector(".check input").click()');
  await sleep(150);
  await page.clickText('Sign this letter');
  await page.waitFor('.letter-paper', 20000);
  await sleep(1200);
  console.log('signed line:', await page.eval('document.querySelector(".signed-line").textContent'));
  console.log('seal id:', await page.eval('[...document.querySelectorAll(".kv dd")][1].textContent'));
  await page.screenshot('/tmp/until-letter-done.png');
  await page.clickText('Check proof');
  await sleep(600);
  console.log('verify pill:', await page.eval('document.querySelector(".pill.good")?.textContent || document.querySelector(".pill.wax")?.textContent'));
  await page.clickText('Kept');
  await page.waitFor('.letter-row', 8000);
  console.log('kept rows:', await page.eval('document.querySelectorAll(".letter-row").length'));
  await page.screenshot('/tmp/until-kept.png');
  console.log('logs:', page.logs.length ? page.logs : 'none');
} catch (e) {
  console.error('DRIVER FAIL:', e.message);
  console.log('logs:', page.logs);
  await page.screenshot('/tmp/until-letter-fail.png').catch(() => {});
  process.exitCode = 1;
} finally {
  await page.close();
  server.kill();
}
