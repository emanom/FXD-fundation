import { test, expect } from "./fixtures.mjs";
import { download } from "./helpers.mjs";

const NOTE = Buffer.from("# Draft heading\n\nOriginal body text.\n");

async function openNote(page) {
  await page.goto("/reader/index.html");
  await page.setInputFiles("#file", { name: "note.md", mimeType: "text/markdown", buffer: NOTE });
  await expect(page.getByRole("heading", { name: "Draft heading" }).first()).toBeVisible();
}
async function typeIntoBody(page, text, current = "Original body text") {
  if ((await page.getAttribute("#editBtn", "aria-pressed")) !== "true") await page.click("#editBtn");
  const para = page.locator("[contenteditable='true']", { hasText: current }).first();
  await para.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type(text);
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
}
const draftCount = page => page.evaluate(() => new Promise(res => {
  const r = indexedDB.open("fxd-drafts", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("drafts", { keyPath: "key" });
  r.onsuccess = () => { const q = r.result.transaction("drafts").objectStore("drafts").count(); q.onsuccess = () => res(q.result); };
}));

test.describe("unsaved-work protection", () => {
  test("an edit is auto-saved and offered back after a reload", async ({ page }) => {
    await openNote(page);
    await typeIntoBody(page, "Words I would hate to lose.");
    await expect.poll(() => draftCount(page), { timeout: 15_000 }).toBe(1);

    await page.evaluate(() => { window.onbeforeunload = null; });
    await page.goto("/reader/index.html"); // new load, same browser storage
    const bar = page.locator("#recoverBar");
    await expect(bar).toBeVisible();
    await expect(bar).toContainText("Draft heading");
    await bar.getByRole("button", { name: "Restore" }).click();
    await expect(page.getByText("Words I would hate to lose.").first()).toBeVisible();
    await expect(bar).toBeHidden();
  });

  test("saving removes the draft, and discarding removes it too", async ({ page }) => {
    await openNote(page);
    await typeIntoBody(page, "Edited once.");
    await expect.poll(() => draftCount(page), { timeout: 15_000 }).toBe(1);
    await download(page, () => page.click("#saveBtn"));
    await expect.poll(() => draftCount(page), { timeout: 5_000 }).toBe(0);

    await typeIntoBody(page, "Edited twice.", "Edited once.");
    await expect.poll(() => draftCount(page), { timeout: 15_000 }).toBe(1);
    page.once("dialog", d => d.accept());
    await page.goto("/reader/index.html");
    page.once("dialog", d => d.accept());
    await page.locator("#recoverBar").getByRole("button", { name: "Discard" }).click();
    await expect(page.locator("#recoverBar")).toBeHidden();
    expect(await draftCount(page)).toBe(0);
  });

  test("leaving with unsaved edits is guarded, and a clean document is not", async ({ page }) => {
    await openNote(page);
    const guard = () => page.evaluate(() => { const e = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; });
    expect(await guard()).toBe(false);
    await typeIntoBody(page, "Now it is dirty.");
    expect(await guard()).toBe(true);
    await download(page, () => page.click("#saveBtn"));
    expect(await guard()).toBe(false);
  });

  test("opening another file asks first when there are unsaved edits", async ({ page }) => {
    await openNote(page);
    await typeIntoBody(page, "Unsaved.");
    let asked = false;
    page.once("dialog", d => { asked = true; d.dismiss(); });
    await page.setInputFiles("#file", { name: "other.md", mimeType: "text/markdown", buffer: Buffer.from("# Other doc\n") });
    await expect.poll(() => asked).toBe(true);
    await expect(page.getByText("Unsaved.").first()).toBeVisible();
  });
});

test.describe("privacy controls", () => {
  test("Clear saved copies removes recent files and drafts, and the privacy page loads", async ({ page, context }) => {
    await openNote(page);
    await typeIntoBody(page, "Something to clear.");
    await expect.poll(() => draftCount(page), { timeout: 15_000 }).toBe(1);
    await page.evaluate(() => { window.__dialogs = 0; });
    page.once("dialog", d => d.accept());
    await page.locator("#openBtn").hover();
    await page.locator("[data-clear-local]").click();
    await expect.poll(() => draftCount(page)).toBe(0);
    expect(await page.evaluate(() => localStorage.getItem("fxd-recent-meta"))).toBeNull();

    const popup = await context.newPage();
    await popup.goto("/reader/privacy.html");
    await expect(popup.getByRole("heading", { name: "Privacy", level: 1 })).toBeVisible();
    await expect(popup.getByText("does not upload them")).toBeVisible();
  });
});
