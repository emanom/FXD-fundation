import { test, expect } from "./fixtures.mjs";
import { download, fxdEntries, contains } from "./helpers.mjs";

test("Open → Sample form can be filled and signed by typing a name", async ({ page }) => {
  const prompts = [];
  page.on("dialog", (d) => {
    if (d.type() === "prompt") prompts.push(d.message());
    d.accept();
  });

  await page.goto("/reader/index.html");
  await expect(page.getByRole("heading", { name: /Northwind Advisory/ }).first()).toBeVisible();

  await page.click("#openMenuBtn");
  const sample = page.locator("#openSampleFormBtn");
  await expect(sample).toBeVisible();
  await expect(sample).toHaveText("Sample form");
  await sample.click();

  await page.locator(".pdf-form-item").first().waitFor();
  await expect(page.locator(".pdf-line", { hasText: "Sign here" }).first()).toBeVisible();
  await expect(page.locator(".pdf-form-item input[type='text']")).toHaveCount(1);
  await expect(page.locator(".pdf-form-item select")).toHaveCount(1);
  await expect(page.locator(".pdf-form-item input[type='checkbox']")).toHaveCount(1);

  await page.click("#editBtn");
  await page.evaluate(() => {
    const text = [...document.querySelectorAll('input[type="text"][data-form-id]')]
      .find((el) => el.placeholder === "Full name");
    const box = document.querySelector('input[type="checkbox"][data-form-id]');
    const sel = document.querySelector("select[data-form-id]");
    text.value = "Alex Example";
    text.dispatchEvent(new Event("input", { bubbles: true }));
    text.dispatchEvent(new Event("change", { bubbles: true }));
    box.checked = true;
    box.dispatchEvent(new Event("change", { bubbles: true }));
    sel.value = "Reviewer";
    sel.dispatchEvent(new Event("change", { bubbles: true }));
  });

  await page.click("#signBtn");
  const signPop = page.locator("#signPop");
  await expect(signPop).toBeVisible();
  await expect(signPop.locator("#signNameInput")).toBeFocused();
  await expect(signPop.locator("#signPlaceBtn")).toBeVisible();
  await expect(signPop.locator("#signDrawBtn")).toHaveText("Draw instead");
  await page.fill("#signNameInput", "Jordan Signer");
  await expect(page.locator("#signPreview")).toHaveText("Jordan Signer");
  await page.click("#signPlaceBtn");
  await expect(page.locator("#signBtn")).toHaveAttribute("aria-pressed", "true");
  expect(prompts).toEqual([]);

  const placed = await page.evaluate(() => {
    const label = [...document.querySelectorAll(".pdf-line")].find((el) => /Sign here/.test(el.textContent));
    label.scrollIntoView({ block: "center" });
    const r = label.getBoundingClientRect();
    const pageEl = label.closest(".page");
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const target = pageEl.querySelector(".grid-layer") || pageEl;
    target.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true, cancelable: true, composed: true,
      clientX: x, clientY: y, pointerId: 1, pointerType: "touch", isPrimary: true, buttons: 1,
    }));
    return { count: PDF_SIGNATURES.length, text: PDF_SIGNATURES[0] && PDF_SIGNATURES[0].text };
  });
  expect(placed.count).toBe(1);
  expect(placed.text).toBe("Jordan Signer");
  await expect(page.locator(".pdf-sign-mark")).toHaveCount(1);

  const saved = await download(page, () => page.locator("#saveBtn").evaluate((el) => el.click()));
  const entries = await fxdEntries(saved.bytes);
  const doc = JSON.parse(Buffer.from(entries["model/document.json"]).toString());
  const forms = doc.nodes.filter((n) => n.pdf && n.pdf.form);
  expect(forms.some((f) => f.pdf.form.kind === "text" && f.pdf.form.name === "Full name" && f.pdf.form.value === "Alex Example")).toBe(true);
  expect(forms.some((f) => f.pdf.form.kind === "checkbox" && f.pdf.form.value === true)).toBe(true);
  expect(forms.some((f) => f.pdf.form.kind === "choice" && f.pdf.form.value === "Reviewer" && f.pdf.form.options.includes("Approver"))).toBe(true);
  expect(doc.meta.pendingSignatures || []).toEqual([]);
  expect(contains(entries["model/document.json"], "Jordan Signer")).toBe(false);
  const raster = entries[doc.nodes.find((n) => n.type === "image").src];
  expect((raster && (raster.byteLength || raster.length)) || 0).toBeGreaterThan(1000);
});
