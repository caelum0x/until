// Part of whole-way.mjs: the office appoints a clerk by code, the clerk seals, the check says why it counts, the clerk is taken back.
// The camera is Chrome's fake one, fed with a picture of the code the other phone shows. SHOTS=<folder> saves every screen.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import encodeQR from "qr";
import { newDailyKey } from "../src/lib/until/signer.ts";
import { keyFile } from "../src/lib/until/codes.ts";
import { toHex } from "../src/lib/until/bytes.ts";

/** One frame of video: white, with the code in the middle. */
function camera(file, text) {
  const W = 640, H = 480, light = Buffer.alloc(W * H, 235);
  if (text) {
    const rows = encodeQR(text, "raw", { border: 4 }), s = Math.floor(H / rows.length), x0 = (W - rows.length * s) >> 1, y0 = (H - rows.length * s) >> 1;
    rows.forEach((row, y) => row.forEach((dark, x) => { if (dark) for (let dy = 0; dy < s; dy++) light.fill(16, (y0 + y * s + dy) * W + x0 + x * s, (y0 + y * s + dy) * W + x0 + (x + 1) * s); }));
  }
  writeFileSync(file, Buffer.concat([Buffer.from(`YUV4MPEG2 W${W} H${H} F15:1 Ip A1:1 C420jpeg\nFRAME\n`), light, Buffer.alloc(W * H / 2, 128)]));
}
const pdf = (words) => Buffer.from(`%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n% ${words}\ntrailer << /Root 1 0 R >>\n%%EOF\n`);

export async function walkClerks({ chromium, at, home, ok, shots }) {
  const seen = join(home, "camera.y4m"); camera(seen);
  const browser = await chromium.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true, args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-video-capture=${seen}`] });
  const faults = [];
  const phone = async () => {
    const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, locale: "en-GB", acceptDownloads: true })).newPage();
    page.setDefaultTimeout(20000);
    page.on("console", (m) => m.type() === "error" && !m.text().includes("404") && faults.push(m.text())); page.on("pageerror", (e) => faults.push(String(e)));
    return page;
  };
  const snap = async (page, name) => {
    if (!shots) return;
    for (const [width, height] of [[1280, 800], [390, 844]]) { await page.setViewportSize({ width, height }); await page.waitForTimeout(350); await page.screenshot({ path: join(shots, `${name}-${width}.png`), fullPage: true }); }
  };
  const button = (page, name) => page.getByRole("button", { name, exact: true });
  const head = (page, text) => page.locator(".letter-title, .sealed-title").filter({ hasText: text }).waitFor();
  try {
    const office = await phone(), clerk = await phone();
    await office.goto(`${at}/#/office/clerks`); await office.locator(".office-name").fill("Registrar"); await office.locator(".office-name").blur();
    await snap(office, "1-clerks-none");
    await button(office, "Add a clerk").click(); await snap(office, "2-office-code");
    const officeText = await office.locator(".code-text").innerText();

    await clerk.goto(`${at}/#/office/clerk`); await head(clerk, "Read the office"); await clerk.locator(".finder video").waitFor(); await snap(clerk, "3-clerk-reads");
    camera(seen, officeText); await clerk.reload();
    await head(clerk, "Show this to your office"); await snap(clerk, "4-clerk-code");
    const clerkText = await clerk.locator(".code-text").innerText();
    ok(/^O-/.test(officeText) && /^C-/.test(clerkText), "the clerk's camera reads the office's code and shows its own");

    camera(seen); await button(office, "Read their code").click(); await office.locator(".finder video").waitFor(); await snap(office, "5-office-reads");
    camera(seen, clerkText); await button(office, "Back").click(); await button(office, "Read their code").click();
    await head(office, "Who is it?"); await office.getByLabel("Name").fill("Ayşe"); await button(office, "10").click(); await button(office, "1 month").click();
    await snap(office, "6-who"); await button(office, "Appoint").click();
    await head(office, "Done."); await snap(office, "7-done"); await button(office, "Finish").click();
    await office.locator(".clerk-list li").waitFor(); ok(/0 of 10/.test(await office.locator(".clerk-list").innerText()), "the office reads the clerk's code with its camera and appoints: 0 of 10 sealed");

    await head(clerk, "You seal for Registrar."); await snap(clerk, "8-clerk-appointed");
    ok(true, "the appointment reaches the clerk's phone by itself");
    const paper = join(home, "diploma.pdf"), second = join(home, "transcript.pdf"); writeFileSync(paper, pdf("diploma")); writeFileSync(second, pdf("transcript"));
    await clerk.getByRole("link", { name: "Seal a paper" }).click(); await clerk.locator(".taker input").setInputFiles(paper); await clerk.locator(".seal-button").waitFor(); await snap(clerk, "9-clerk-paper");
    await clerk.locator(".seal-button").click(); await clerk.locator(".settled").waitFor({ timeout: 60000 }); await snap(clerk, "10-clerk-sealed");
    const [download] = await Promise.all([clerk.waitForEvent("download"), button(clerk, "Keep the proof").click()]);
    const proof = join(home, "diploma.until"); writeFileSync(proof, readFileSync(await download.path()));
    ok(JSON.parse(readFileSync(proof, "utf8")).signer.because.some((b) => b.is === "appointed"), "the clerk seals, and the proof carries the office's appointment");

    await office.goto(`${at}/#/office`); await office.locator(".taker input").setInputFiles([paper, proof]); await head(office, "Still the same.");
    await office.locator(".why").waitFor(); await office.getByText("Ayşe, a clerk of Registrar").waitFor(); await office.getByText("it stands").waitFor(); await snap(office, "11-check");
    ok(/appointed this key until .*at most 10 documents/.test(await office.locator(".why").innerText()), "the check names the clerk and why it counts");

    await office.goto(`${at}/#/office/clerks`); await office.getByText("1 of 10").waitFor(); await snap(office, "12-clerks-list");
    await button(office, "Take back").click(); await button(office, "Press again to take back").click(); await office.getByText("taken back").waitFor(); await snap(office, "13-taken-back");
    ok(true, "the list counts 1 of 10, and the clerk is taken back");

    const before = faults.length; // the refusal itself is told to the console, and only that may be
    await clerk.goto(`${at}/#/office`); await clerk.reload(); await clerk.locator(".taker input").setInputFiles(second); await clerk.locator(".seal-button").click();
    await clerk.getByRole("alert").filter({ hasText: "taken this back" }).waitFor({ timeout: 60000 }); await snap(clerk, "14-refused");
    ok(true, "the next seal of that clerk is refused, and the phone says so");
    faults.splice(before, faults.length, ...faults.slice(before).filter((f) => !/status of 400|clerk not active/.test(f)));
    await clerk.goto(`${at}/#/office/clerk`); await head(clerk, "taken this back"); await snap(clerk, "15-clerk-ended");

    // cameras fail: the second clerk's key arrives as a file
    const other = join(home, "key.json"); writeFileSync(other, keyFile(toHex(newDailyKey().publicKey)));
    camera(seen); await button(office, "Add a clerk").click(); await button(office, "Read their code").click(); await office.locator(".file-way input").setInputFiles(other);
    await head(office, "Who is it?"); await office.getByLabel("Name").fill("Mehmet"); await button(office, "Appoint").click(); await head(office, "Done."); await button(office, "Finish").click();
    await office.getByText("Mehmet").waitFor(); ok(true, "a key opened as a file appoints a clerk as well");

    const words = await office.evaluate(() => new Promise((done, failed) => {
      const open = indexedDB.open("until-app"); open.onerror = failed;
      open.onsuccess = () => { const db = open.result, store = db.transaction(db.objectStoreNames[0]).objectStore(db.objectStoreNames[0]), get = store.get("signer:device"); get.onsuccess = () => done(get.result.words); get.onerror = failed; };
    }));
    await button(office, "Change the key").click(); await office.getByLabel("The 24 words").fill(words); await snap(office, "16-new-key");
    await button(office, "Change the key").click(); await head(office, "The key is changed."); await snap(office, "17-key-changed"); await button(office, "Finish").click();
    await office.getByText("ended with the old key").waitFor(); await snap(office, "18-clerks-after"); ok(true, "the 24 words change the key, and the older clerks end with it");

    await clerk.goto(`${at}/#/office/clerk`); await button(clerk, "Leave this office").click(); await head(clerk, "Read the office");
    await office.goto(`${at}/#/office`); await snap(office, "19-office");
    ok(faults.length === 0, `no fault in either phone ${faults.slice(0, 3).join(" | ")}`);
  } finally { await browser.close(); }
}
