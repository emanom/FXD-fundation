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

    const prompts = [];
    page.on("dialog", d => { if (d.type() === "prompt") prompts.push(d.message()); d.dismiss(); });
    await page.click("#signBtn");
    await page.fill("#signNameInput", "Jordan Signer");
    await page.click("#signPlaceBtn");
    await expect(page.locator("#signBtn")).toHaveAttribute("aria-pressed", "true");
    expect(prompts).toEqual([]);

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

  test("Sign draws an ink signature that save burns into the page image", async ({ page }) => {
    await openPdf(page, await makePdf());
    await page.click("#editBtn");
    await page.click("#signBtn");
    await page.click("#signDrawBtn");
    await expect(page.locator("#inkPadModal")).toBeVisible();

    await page.evaluate(() => {
      const canvas = document.querySelector("#inkPadCanvas");
      const r = canvas.getBoundingClientRect();
      const fire = (type, nx, ny) => {
        canvas.dispatchEvent(new PointerEvent(type, {
          bubbles: true, cancelable: true, composed: true,
          clientX: r.left + nx * r.width, clientY: r.top + ny * r.height,
          pointerId: 7, pointerType: "pen", isPrimary: true, buttons: type === "pointerup" ? 0 : 1,
        }));
      };
      fire("pointerdown", 0.15, 0.55);
      fire("pointermove", 0.35, 0.35);
      fire("pointermove", 0.55, 0.65);
      fire("pointermove", 0.8, 0.4);
      fire("pointerup", 0.8, 0.4);
    });
    await page.click("#inkPadUse");
    await expect(page.locator("#signBtn")).toHaveAttribute("aria-pressed", "true");

    const placed = await page.evaluate(() => {
      const pageEl = document.querySelector(".page");
      pageEl.scrollIntoView({ block: "center" });
      const r = pageEl.getBoundingClientRect();
      const x = r.left + r.width * 0.55, y = r.top + r.height * 0.4;
      const target = pageEl.querySelector(".grid-layer") || pageEl;
      target.dispatchEvent(new PointerEvent("pointerdown", {
        bubbles: true, cancelable: true, composed: true,
        clientX: x, clientY: y, pointerId: 2, pointerType: "touch", isPrimary: true, buttons: 1,
      }));
      return { count: PDF_SIGNATURES.length, sig: PDF_SIGNATURES[0] };
    });
    expect(placed.count).toBe(1);
    expect(placed.sig.kind).toBe("ink");
    expect(placed.sig.strokes?.length).toBeGreaterThan(0);
    await expect(page.locator(".pdf-sign-mark.pdf-sign-ink")).toHaveCount(1);

    const saved = await download(page, () => page.click("#saveBtn"));
    const entries = await fxdEntries(saved.bytes);
    const doc = JSON.parse(Buffer.from(entries["model/document.json"]).toString());
    expect(doc.meta?.pendingSignatures || []).toEqual([]);
    const raster = entries[doc.nodes.find(n => n.type === "image").src];
    expect(raster?.byteLength || raster?.length).toBeGreaterThan(1000);
  });

  test("Edit mode can create text, checkbox and choice form fields", async ({ page }) => {
    // Fail loud if a stray prompt dialog appears — create must be instant.
    page.on("dialog", async d => {
      await d.dismiss();
      throw new Error(`Unexpected dialog during form create: ${d.message()}`);
    });

    await openPdf(page, await makePdf());
    await page.click("#editBtn");
    await expect(page.locator("#formBtn")).toBeVisible();
    await expect(page.locator("#addBtn")).toHaveText("Insert");

    // Toolbar Form → Text field creates immediately (no name prompt).
    await page.click("#formBtn");
    await page.locator("#formPop").locator("[data-form-add='text']").click();
    await expect(page.locator(".pdf-form-item")).toHaveCount(1);
    const textItem = page.locator(".pdf-form-item").first();
    await expect(textItem).toBeVisible();
    await expect(textItem.locator("input[type='text']")).toBeVisible();
    // New field is selected and focused so the user can type right away.
    await expect(textItem).toHaveClass(/is-selected/);
    await expect(textItem.locator("input[type='text']")).toBeFocused();
    const box1 = await textItem.boundingBox();
    expect(box1?.width || 0).toBeGreaterThan(40);
    expect(box1?.height || 0).toBeGreaterThan(10);

    // A second text field gets a unique default name (Field 2).
    await page.click("#formBtn");
    await page.locator("#formPop").locator("[data-form-add='text']").click();
    await expect(page.locator(".pdf-form-item")).toHaveCount(2);
    const names = await page.evaluate(() =>
      DOC.nodes.filter(n => n.pdf?.form?.kind === "text").map(n => n.pdf.form.name));
    expect(names).toEqual(expect.arrayContaining(["Field", "Field 2"]));

    // Right-click context menu places a checkbox at the pointer — still no dialog.
    await page.evaluate(() => {
      const pageEl = document.querySelector(".page");
      pageEl.scrollIntoView({ block: "center" });
      const r = pageEl.getBoundingClientRect();
      const x = r.left + r.width * 0.3, y = r.top + r.height * 0.55;
      pageEl.dispatchEvent(new MouseEvent("contextmenu", {
        bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2,
      }));
    });
    await expect(page.locator("#pageCtxMenu")).toBeVisible();
    await page.locator("#pageCtxMenu").locator("[data-ctx='form-checkbox']").click();
    await expect(page.locator(".pdf-form-item")).toHaveCount(3);
    await expect(page.locator(".pdf-form-item input[type='checkbox']")).toHaveCount(1);

    // Dropdown via helper (same create path as menus).
    await page.evaluate(() => {
      gridAddFormAt("choice", 0, { x: 72, y: 500 }, { name: "Status", options: ["Draft", "Review", "Done"] });
    });

    await expect(page.locator(".pdf-form-item")).toHaveCount(4);
    await expect(page.locator(".pdf-form-item input[type='text']")).toHaveCount(2);
    await expect(page.locator(".pdf-form-item input[type='checkbox']")).toHaveCount(1);
    await expect(page.locator(".pdf-form-item select")).toHaveCount(1);

    // Fill values and persist through .fxd round-trip.
    await page.evaluate(() => {
      const text = document.querySelector('input[type="text"][data-form-id]');
      const box = document.querySelector('input[type="checkbox"][data-form-id]');
      const sel = document.querySelector("select[data-form-id]");
      text.value = "Pat Author";
      text.dispatchEvent(new Event("input", { bubbles: true }));
      text.dispatchEvent(new Event("change", { bubbles: true }));
      box.checked = true;
      box.dispatchEvent(new Event("change", { bubbles: true }));
      sel.value = "Review";
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const saved = await download(page, () => page.locator("#saveBtn").evaluate(el => el.click()));
    const entries = await fxdEntries(saved.bytes);
    const doc = JSON.parse(Buffer.from(entries["model/document.json"]).toString());
    const forms = doc.nodes.filter(n => n.pdf?.form);
    expect(forms.length).toBe(4);
    expect(forms.some(f => f.pdf.form.kind === "text" && f.pdf.form.value === "Pat Author")).toBe(true);
    expect(forms.some(f => f.pdf.form.kind === "checkbox" && f.pdf.form.value === true)).toBe(true);
    expect(forms.some(f => f.pdf.form.kind === "choice" && f.pdf.form.name === "Status"
      && f.pdf.form.value === "Review" && f.pdf.form.options?.includes("Done"))).toBe(true);
  });

  test("blocked prompt cannot prevent form field creation", async ({ page }) => {
    await openPdf(page, await makePdf());
    await page.click("#editBtn");
    // Simulate browsers / embeds that suppress window.prompt (returns null).
    await page.evaluate(() => { window.prompt = () => null; });
    await page.click("#formBtn");
    await page.locator("#formPop").locator("[data-form-add='text']").click();
    await expect(page.locator(".pdf-form-item")).toHaveCount(1);
    await expect(page.locator(".pdf-form-item input[type='text']")).toBeVisible();
  });

  test("Form toolbar and place-here menus expose form fields clearly", async ({ page }) => {
    await openPdf(page, await makePdf());
    await page.click("#editBtn");

    await expect(page.locator("#formBtn")).toBeVisible();
    await page.click("#formBtn");
    const formPop = page.locator("#formPop");
    await expect(formPop).toBeVisible();
    await expect(formPop.locator("[data-form-add='text']")).toBeVisible();
    await expect(formPop.locator("[data-form-add='checkbox']")).toBeVisible();
    await expect(formPop.locator("[data-form-add='choice']")).toBeVisible();
    await page.mouse.click(8, 8);

    await page.click("#addBtn");
    const insert = page.locator("#addMenu");
    await expect(insert).toBeVisible();
    await expect(insert.locator("[data-add='form-text']")).toHaveCount(0);
    await expect(insert.locator(".menu-label").filter({ hasText: "Content" })).toBeVisible();
    await page.mouse.click(8, 8);

    await page.evaluate(() => {
      const pageEl = document.querySelector(".page");
      pageEl.scrollIntoView({ block: "center" });
      const r = pageEl.getBoundingClientRect();
      pageEl.dispatchEvent(new MouseEvent("contextmenu", {
        bubbles: true, cancelable: true,
        clientX: r.left + r.width * 0.4, clientY: r.top + r.height * 0.4, button: 2,
      }));
    });
    const ctx = page.locator("#pageCtxMenu");
    await expect(ctx).toBeVisible();
    await expect(ctx.locator(".menu-label").filter({ hasText: "Form" })).toBeVisible();
    await expect(ctx.locator("[data-ctx='form-text']")).toBeVisible();
    await expect(ctx.locator("[data-ctx='heading']")).toBeVisible();
  });

  test("DocLang view shows XML alongside Tree", async ({ page }) => {
    await openPdf(page, await makePdf());
    await page.locator("#viewGroupToggle").click();
    const doclangBtn = page.locator('#viewToggle [data-view="doclang"]');
    await expect(doclangBtn).toBeVisible();
    await doclangBtn.click();
    const ta = page.locator("#doclangText");
    await expect(ta).toBeVisible();
    await expect(ta.locator("details.xml-node").first()).toBeVisible();
    await expect.poll(async () => {
      const v = await ta.textContent();
      return v && v.includes("doclang") ? v : "";
    }, { timeout: 15000 }).not.toEqual("");
    await page.locator("#doclangCollapse").click();
    await expect(ta.locator("details.xml-node").first()).toHaveJSProperty("open", false);
    await page.locator("#doclangExpand").click();
    await expect(ta.locator("details.xml-node").first()).toHaveJSProperty("open", true);
    await expect(page.locator("#doclangStatus")).toContainText("DocLang");
  });

  test("mobile top menu stays visible after editing", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openPdf(page, await makePdf());
    await page.click("#editBtn");
    await expect(page.locator("#editBtn")).toHaveAttribute("aria-label", "Done");
    await expect(page.locator("#editBtn")).toBeInViewport();
    // Zoom chrome collapses while editing so File/Done stay on-screen.
    await expect(page.locator("#zoomToggle")).toBeHidden();

    await page.click("#formBtn");
    await page.locator("#formPop").locator("[data-form-add='text']").click();
    await page.locator(".pdf-form-item input").first().click();
    await page.keyboard.type("mobile");

    // Simulate a layout-viewport pan that used to hide the header after focus.
    await page.evaluate(() => {
      window.scrollTo(0, 320);
      document.documentElement.scrollTop = 320;
      document.body.scrollTop = 320;
    });
    await expect.poll(async () => page.evaluate(() => window.scrollY)).toBe(0);
    await expect(page.locator("header")).toBeVisible();
    await expect(page.locator("#editBtn")).toBeInViewport();
    const editTop = await page.locator("#editBtn").evaluate(el => el.getBoundingClientRect().top);
    expect(editTop).toBeGreaterThanOrEqual(0);

    await page.click("#editBtn"); // Done
    await expect(page.locator("#editBtn")).toHaveAttribute("aria-label", "Edit");
    await expect(page.locator("#editBtn")).toBeInViewport();
    await expect(page.locator("#zoomToggle")).toBeVisible();
  });
});
