// Part of whole-way.mjs: "Seal your work" on a phone. GitHub is played here, the chain and our server are real.
// Every sentence for a trouble is seen once, a commit is sealed with its contract, and a forged record is sent to the server.
import { join } from "node:path";
import { writeFileSync, readFileSync } from "node:fs";
import { verify, parseProof } from "../src/lib/until/proof.ts";
import { utf8 } from "../src/lib/until/bytes.ts";

const SHA = "3f2a".padEnd(40, "1"), TREE = "9c".padEnd(40, "2");
const commit = { sha: SHA, commit: { message: "feat: the relay pays\n\nmore", tree: { sha: TREE }, committer: { date: "2027-01-01T10:57:20Z" }, author: null } };

export async function walkWork({ chromium, at, contract, ok, shots, label }) {
  const browser = await chromium.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
  const c = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, locale: "en-GB", acceptDownloads: true, permissions: ["clipboard-read", "clipboard-write"] });
  const page = await c.newPage(), faults = []; page.setDefaultTimeout(30000);
  page.on("console", (m) => m.type() === "error" && !m.text().startsWith("Failed to load resource") && faults.push(m.text())); page.on("pageerror", (e) => faults.push(String(e)));
  let github = "fine", key = "", gone = false; const cors = { "access-control-allow-origin": "*", "access-control-expose-headers": "x-ratelimit-remaining,x-ratelimit-reset" };
  await c.route("https://api.github.com/**", (r) => {
    const say = (status, body, headers = {}) => r.fulfill({ status, headers: { ...cors, ...headers }, contentType: "application/json", body: JSON.stringify(body) });
    if (github === "offline") return r.abort();
    if (github === "limit") return say(403, {}, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 1800) });
    if (github === "missing" || gone) return say(404, {});
    if (github === "empty") return say(409, {});
    return say(200, r.request().url().includes("/commits?") ? [commit] : commit);
  });
  await c.route("https://raw.githubusercontent.com/**", (r) => r.fulfill({ status: key ? 200 : 404, headers: cors, contentType: "text/plain", body: key || "404" }));
  const snap = async (name) => { if (shots) await page.screenshot({ path: join(shots, `work-${label}-${name}.png`), fullPage: true }); };
  const repo = page.locator("form input").first(), deed = page.locator("form input").nth(1), press = page.locator("form .main-button"), told = page.locator(".seal-under.told");

  await page.goto(`${at}/#/work`); await repo.waitFor(); await snap("1-ask");
  const says = async (what, text, how = {}) => { github = how.github ?? "fine"; await repo.fill(how.repo ?? "github.com/you/project"); await deed.fill(how.contract ?? ""); await press.click(); await told.filter({ hasText: text }).waitFor({ timeout: 8000 }); ok(true, `work: ${what} has its own sentence`); };
  await says("a wrong address", "This is no GitHub address", { repo: "https://gitlab.com/you/project" });
  await says("a private or missing repository", "GitHub shows nothing there", { github: "missing" });
  await says("an empty repository", "has no commit yet", { github: "empty" });
  await says("a used-up hour", "It goes on at", { github: "limit" });
  await says("no connection", "GitHub does not answer", { github: "offline" });
  await says("a wrong contract", "0x and 40 characters", { contract: "0x12" });
  await says("a contract that is not there", "no contract at this address", { contract: "0x" + "de".repeat(20) });

  github = "fine"; await repo.fill("https://github.com/you/project.git"); await deed.fill(contract); await press.click();
  await page.locator(".work-facts").waitFor(); await snap("2-read");
  await page.locator(".seal-button").click(); await page.locator(".line-code").waitFor({ timeout: 60000 }); await page.locator(".badge-row img").evaluate((i) => i.decode()); await snap("3-done");
  const line = await page.locator(".line-code").innerText(), id = /\/s\/(\d+)\/badge/.exec(line)[1];
  ok(line === `[![sealed on X Layer](${at}/s/${id}/badge.svg)](${at}/s/${id})`, "work: the line for the README names this seal");
  await page.locator("section .main-button").click(); ok(await page.evaluate(() => navigator.clipboard.readText()) === line, "work: one press copies it");
  const save = async (n) => { const [d] = await Promise.all([page.waitForEvent("download"), page.locator(".two .quiet").nth(n).click()]); return readFileSync(await d.path(), "utf8"); };
  const record = await save(0), proof = await save(1), r = JSON.parse(record);
  ok(verify(parseProof(proof), utf8(record)).ok && r.commit === SHA && r.tree === TREE && r.contract === contract.toLowerCase() && r.repo === "github.com/you/project", "work: both saved files belong together and name commit, content and contract");

  const sign = await fetch(`${at}/s/${id}/badge.svg`), svg = await sign.text();
  ok(sign.status === 200 && sign.headers.get("content-type").startsWith("image/svg") && /sealed on X Layer, \d{1,2} \w+ 20\d\d/.test(svg) && !svg.includes("you/project"), "work: the badge is a picture with our date and no word from outside");
  if (shots) writeFileSync(join(shots, `work-${label}-badge.svg`), svg);
  ok((await (await fetch(`${at}/s/${id}`, { redirect: "manual" })).text()).includes("you/project: this commit was there."), "work: a shared address says which repository");
  const code = await page.locator(".key-note .mono").innerText(); key = `# our key\n${code}\n`;
  await page.locator(`a[href="#/wall/${id}"]`).click(); await page.getByText("GitHub shows this commit today").waitFor(); await page.getByText("The repository names this key").waitFor(); await snap("4-seal"); ok(true, "work: the page of the seal asks GitHub again and sees the key in the repository");
  gone = true; await page.reload(); await page.getByText("does not show this commit any more").waitFor(); ok(true, "work: a commit that was taken away is said");

  const send = async (body) => (await fetch(`${at}/v1/work`, { method: "POST", headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) })).status;
  ok(await send({ record: record.replace("you/project", "you/other"), proof: JSON.parse(proof) }) === 400, "work: a changed record is refused");
  ok(await send({ record: record.replace('"v":1,', '"v":1, '), proof: JSON.parse(proof) }) === 400, "work: a record written another way is refused");
  ok(await send({ record: '{"v":1}', proof: {} }) === 400 && await send("x".repeat(70_000)) === 413, "work: rubbish and floods are refused");
  const else_ = id === "1" ? "999" : "1"; // in the whole walk the first seal is a letter
  ok(await (await fetch(`${at}/v1/work/${else_}`)).json() === null && (await fetch(`${at}/s/${else_}/badge.svg`)).status === 404, "work: what is no work has no record and no badge");
  await page.goto(`${at}/#/price`); await page.locator(".law-number").waitFor(); await snap("5-price");
  const laws = JSON.parse(readFileSync(new URL("../src/data/laws.json", import.meta.url))), sheet = await page.locator(".law-sheet").innerText();
  ok(sheet.includes(String(laws.read)) && sheet.includes(String(laws.signed)) && await page.locator(".prices div").count() === 4, "price: four prices, and the laws as they were counted");
  ok(!faults.length, `work: no fault in the browser${faults.length ? ": " + faults.join(" | ") : ""}`);
  await browser.close();
}
