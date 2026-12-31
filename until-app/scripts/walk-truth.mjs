// Who is believed? The browser asks X Layer itself. Here our own server lies, then is gone, then the chain is silent.
import { writeFileSync } from "node:fs";
import { join } from "node:path";

/** @param {{ letter: { proof: any }, bytes: Uint8Array, asked: { direct: number, cut: boolean } }} p a sealed letter, the bytes that were signed, and the counted way to the chain */
export async function walkTruth({ chromium, at, home, ok, letter, bytes, asked }) {
  const browser = await chromium.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
  const paper = join(home, "truth.txt"), proof = join(home, "truth.txt.until");
  writeFileSync(paper, bytes); writeFileSync(proof, JSON.stringify(letter.proof));
  const visit = async (lies) => {
    const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "en-GB" })).newPage(); page.setDefaultTimeout(25000);
    await page.goto(`${at}/#/office`); await page.locator(".taker input").waitFor(); await page.waitForTimeout(500);
    for (const [where, what] of Object.entries(lies)) await page.route(where, what);
    await page.locator(".taker input").setInputFiles([paper, proof]);
    await page.locator('.desk[aria-busy="false"]').waitFor(); await page.waitForFunction(() => !/…/.test(document.querySelector(".facts")?.textContent ?? "…"));
    const said = { facts: await page.locator(".facts").innerText(), title: await page.locator(".letter-title").innerText(), under: await page.locator(".seal-under").innerText() };
    await page.context().close(); return said;
  };
  const json = (v) => (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify(v) });

  let before = asked.direct, said = await visit({});
  ok(said.title === "Still the same." && /this browser asked, not our server/.test(said.under) && asked.direct > before, "a paper is checked at the chain itself, by the visitor's browser");
  said = await visit({ "**/v1/check": json({ state: 2 }), "**/v1/seal/**": json({ seal: { ...letter.proof.seal, signerId: letter.proof.signer.id, revoked: true, sealedAt: 978307200 }, signer: { name: "Somebody else" } }) });
  ok(said.title === "Still the same." && /this browser asked/.test(said.under), "our server says it was taken back: the chain is believed, not we");
  said = await visit({ "**/v1/seal/**": json({ seal: { ...letter.proof.seal, signerId: letter.proof.signer.id, revoked: false, sealedAt: letter.proof.chain.time }, signer: { name: "Somebody else" } }) });
  ok(said.title === "Still the same." && (!/Somebody else/.test(said.facts) || /Believe neither|says our server/.test(said.facts)), "our server gives another name: the page says that it is only our word");
  const other = structuredClone(letter.proof); other.seal.id = "999999"; writeFileSync(proof, JSON.stringify(other));
  said = await visit({ "**/v1/check": json({ state: 1 }), "**/v1/seal/**": json({ seal: { ...letter.proof.seal, signerId: letter.proof.signer.id, revoked: false, sealedAt: letter.proof.chain.time }, signer: null }) });
  ok(said.title !== "Still the same.", `our server vouches for a seal that is not there: refused ("${said.title}")`);
  writeFileSync(proof, JSON.stringify(letter.proof)); asked.cut = true; said = await visit({}); asked.cut = false;
  ok(said.title === "Still the same." && !/this browser asked/.test(said.under), "the chain does not answer this browser: our server is asked, and the page says so");
  await browser.close();
}
