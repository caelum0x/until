// Part of whole-way.mjs: the wall and the page for judges, every attack button pressed. SHOTS=<folder> saves every screen.
import { writeFileSync } from "node:fs";
import { join } from "node:path";

/** @param {{ letter: string | null }} expect the text of a published letter, or null when the chain is still empty */
export async function walkPublic({ chromium, at, home, ok, shots, letter, label }) {
  const browser = await chromium.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
  const faults = [];
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, locale: "en-GB" })).newPage();
  page.setDefaultTimeout(30000);
  // the browser logs every refused send; an attack is meant to be refused there, and nowhere else
  page.on("console", (m) => m.type() === "error" && !m.text().startsWith("Failed to load resource") && faults.push(m.text())); page.on("pageerror", (e) => faults.push(String(e)));
  page.on("response", (r) => r.status() >= 400 && new URL(r.url()).pathname !== "/v1/send" && faults.push(`${r.status()} ${r.url()}`));
  const snap = async (name) => {
    if (!shots) return;
    for (const [width, height] of [[1280, 800], [390, 844]]) {
      await page.setViewportSize({ width, height }); await page.waitForTimeout(400);
      await page.screenshot({ path: join(shots, `${label}-${name}-${width}.png`), fullPage: true });
      await page.screenshot({ path: join(shots, `${label}-${name}-${width}-top.png`) });
    }
  };
  const words = () => page.locator("main").innerText();
  const real = label === "chain";
  try {
    await page.goto(`${at}/#/judges`); await page.locator(".which-chain").waitFor();
    ok(real ? /runs on X Layer/.test(await words()) : /not on X Layer/.test(await words()), `${label}: the page for judges says which chain it is on`);
    if (letter === null) {
      await page.getByText("No letter has been published").waitFor();
      ok(/Not deployed\./.test(await words()), `${label}: empty states for the letter and the addresses`);
      await page.goto(`${at}/#/wall`); await page.getByText("Nothing has been sealed").waitFor(); await snap("wall-empty"); ok(true, `${label}: an empty wall says so`);
      await page.goto(`${at}/#/judges`);
    } else {
      await page.getByRole("button", { name: "Check it yourself" }).click(); await page.locator(".real-letter .came-back").waitFor();
      ok((await page.locator(".real-letter .came-back b").allInnerTexts()).join() === "Holds,Holds,Holds,Holds", `${label}: the published letter holds: text, key, signature, chain`);
    }
    for (const a of ["twice", "letter", "clerk", "name", "oldKey"]) {
      const one = page.locator(`[data-attack="${a}"]`);
      await one.getByRole("button").click(); await one.locator(".came-back").waitFor({ timeout: 90000 });
      const got = await one.locator(".came-back li").evaluateAll((l) => l.map((e) => e.className));
      const want = a === "oldKey" ? "refused,limit" : Array(got.length).fill("refused").join();
      ok(got.join() === want, `${label}: attack "${a}": ${(await one.locator(".came-back code").allInnerTexts()).join(" | ")}`);
    }
    const sealBook = page.getByRole("button", { name: "until-core/contracts/src/SealBook.sol" });
    await sealBook.click(); ok((await page.locator(".source-text").innerText()).includes("contract SealBook"), `${label}: the source opens on the page`);
    await sealBook.click();
    await snap("judges");
    await page.getByRole("button", { name: "Türkçe" }).click(); await page.getByText("Jüri için.").waitFor(); await snap("judges-tr"); await page.getByRole("button", { name: "English" }).click();

    await page.goto(`${at}/#/wall`); await page.locator(".wall a").first().waitFor();
    const wall = await words(), ids = await page.locator(".wall a").evaluateAll((l) => l.map((e) => Number(e.hash.split("/").pop())));
    ok(ids.every((id, i) => i === 0 || id < ids[i - 1]) && ids.length > 0, `${label}: ${ids.length} envelopes, newest first`);
    ok(!letter || !letter.split("\n").some((line) => wall.includes(line)), `${label}: the wall shows no word of a letter`);
    const listed = await (await fetch(`${at}/v1/seals?limit=48`)).json();
    ok(listed.items.every((s) => Object.keys(s).sort().join() === "count,forLife,id,kind,name,revoked,root,sealedAt,signerId,validUntil"), `${label}: the list gives public parts only`);
    await snap("wall");
    await page.locator(".wall a").first().click(); await page.getByText("This seal stands.").waitFor();
    ok(/signature on the record is real/.test(await words()), `${label}: an envelope opens its check, signature verified in the browser`);
    const other = join(home, "other.txt"); writeFileSync(other, "not what was sealed");
    await page.locator('input[type="file"]').setInputFiles(other); await page.getByText("This is not the file that was sealed.").waitFor();
    ok(true, `${label}: another file is told apart`);
    await snap("seal");
    await page.getByRole("button", { name: "Türkçe" }).click(); await snap("seal-tr"); await page.getByRole("button", { name: "English" }).click();
    await page.emulateMedia({ colorScheme: "dark" }); await page.goto(`${at}/#/wall`); await page.locator(".wall a").first().waitFor(); await snap("wall-dark");
    ok(faults.length === 0, `${label}: no fault in the browser ${faults.slice(0, 2).join(" | ")}`);
  } finally { await browser.close(); }
}
