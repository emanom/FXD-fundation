import { test, expect } from "./fixtures.mjs";
import {
  makePdf, makeFormPdf, openPdf, download, fxdEntries, contains, KEEP,
} from "./helpers.mjs";

test.describe("PDF suite baselines (forms + signing)", () => {
  test("imported AcroForm fields are fillable and survive save", async ({ page }) => {
    await page.goto("/reader/index.html");
    await page.setInputFiles("#file", {
      name: "application.pdf",
      mimeType: "application/pdf",
      buffer: await makeFormPdf(),
    });
    await page.locator(".pdf-form-item").first().waitFor();
    await expect(page.locator(".pdf-form-item")).toHaveCount(2);

    await page.click("#editBtn");
    // Set values from script: on the Pixel 7 project, Playwright's check()/fill() can
    // hang waiting for actionability when the field sits under chrome or off-screen.
    await page.evaluate(() => {
      const text = document.querySelector('input[type="text"][data-form-id]');
      const box = document.querySelector('input[type="checkbox"][data-form-id]');
      text.value = "Alex Example";
      text.dispatchEvent(new Event("input", { bubbles: true }));
      text.dispatchEvent(new Event("change", { bubbles: true }));
      box.checked = true;
      box.dispatchEvent(new Event("change", { bubbles: true }));
      if (document.activeElement) document.activeElement.blur();
    });

    const saved = await download(page, () => page.locator("#saveBtn").evaluate(el => el.click()));
    const entries = await fxdEntries(saved.bytes);
    const doc = JSON.parse(Buffer.from(entries["model/document.json"]).toString());
    const forms = doc.nodes.filter(n => n.pdf?.form);
    expect(forms.length).toBe(2);
    expect(forms.some(f => f.pdf.form.kind === "text" && f.pdf.form.value === "Alex Example")).toBe(true);
    expect(forms.some(f => f.pdf.form.kind === "checkbox" && f.pdf.form.value === true)).toBe(true);

    // Reopen: values are still there and editable
    await page.goto("/reader/index.html");
    await page.setInputFiles("#file", { name: saved.name, mimeType: "application/zip", buffer: saved.bytes });
    await page.locator(".pdf-form-item input[type='text'][data-form-id]").waitFor();
    await expect(page.locator(".pdf-form-item input[type='text'][data-form-id]")).toHaveValue("Alex Example");
    await expect(page.locator(".pdf-form-item input[type='checkbox'][data-form-id]")).toBeChecked();
  });

  test("Sign places a typed signature that save burns into the page image", async ({ page }) => {
    await openPdf(page, await makePdf());
    await page.click("#editBtn");
    await expect(page.locator("#signBtn")).toBeVisible();

    page.once("dialog", d => d.accept("Jordan Signer"));
    await page.click("#signBtn");
    await expect(page.locator("#signBtn")).toHaveAttribute("aria-pressed", "true");

    const placed = await page.evaluate(() => {
      const pageEl = document.querySelector(".page");
      pageEl.scrollIntoView({ block: "center" });
      const r = pageEl.getBoundingClientRect();
      const x = r.left + r.width * 0.25, y = r.top + r.height * 0.35;
      const target = pageEl.querySelector(".grid-layer") || pageEl;
      target.dispatchEvent(new PointerEvent("pointerdown", {
        bubbles: true, cancelable: true, composed: true,
        clientX: x, clientY: y, pointerId: 1, pointerType: "touch", isPrimary: true, buttons: 1,
      }));
      return { count: PDF_SIGNATURES.length, sig: PDF_SIGNATURES[0] };
    });
    expect(placed.count).toBe(1);
    expect(placed.sig.text).toBe("Jordan Signer");
    await expect(page.locator(".pdf-sign-mark")).toHaveCount(1);

    const saved = await download(page, () => page.click("#saveBtn"));
    const entries = await fxdEntries(saved.bytes);
    expect(contains(entries["model/document.json"], "Jordan Signer")).toBe(false); // burned, not left pending
    const doc = JSON.parse(Buffer.from(entries["model/document.json"]).toString());
    expect(JSON.stringify(doc.nodes)).toContain(KEEP);
    const raster = entries[doc.nodes.find(n => n.type === "image").src];
    expect(raster?.byteLength || raster?.length).toBeGreaterThan(1000);
  });
});
