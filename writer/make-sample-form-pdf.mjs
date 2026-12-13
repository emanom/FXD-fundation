// Builds reader/sample-form.pdf: a one-page AcroForm someone can open in the web reader
// to try filling fields and placing a signature.
//
//   node writer/make-sample-form-pdf.mjs
import { writeFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

const here = dirname(fileURLToPath(import.meta.url));
const outPath = join(here, "../reader/sample-form.pdf");

const ink = rgb(0.07, 0.09, 0.12);
const muted = rgb(0.32, 0.36, 0.42);
const line = rgb(0.12, 0.28, 0.48);
const boxFill = rgb(0.95, 0.97, 0.99);

export async function makeSampleFormPdf() {
  const doc = await PDFDocument.create();
  doc.setTitle("Sample form");
  doc.setAuthor("FXD");
  doc.setSubject("Fill the fields, then sign in the box");
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([612, 792]);

  page.drawText("Sample form", { x: 72, y: 740, size: 22, font: bold, color: ink });
  page.drawText("Fill the fields below. Then click Edit, Sign, and click inside the signature box.", {
    x: 72, y: 712, size: 11, font, color: muted,
  });

  page.drawText("Full name", { x: 72, y: 668, size: 12, font, color: ink });
  page.drawText("Role", { x: 72, y: 618, size: 12, font, color: ink });
  page.drawText("I agree to the terms", { x: 96, y: 572, size: 12, font, color: ink });

  const form = doc.getForm();
  const name = form.createTextField("Full name");
  name.setText("");
  name.addToPage(page, { x: 180, y: 652, width: 280, height: 22 });

  const role = form.createDropdown("Role");
  role.addOptions(["Applicant", "Reviewer", "Approver"]);
  role.addToPage(page, { x: 180, y: 602, width: 200, height: 22 });

  const agree = form.createCheckBox("Agree");
  agree.addToPage(page, { x: 72, y: 568, width: 14, height: 14 });

  const sigX = 72, sigY = 360, sigW = 360, sigH = 110;
  page.drawRectangle({
    x: sigX, y: sigY, width: sigW, height: sigH,
    borderColor: line, borderWidth: 1.5, color: boxFill,
  });
  page.drawText("Sign here", { x: sigX + 16, y: sigY + sigH - 28, size: 16, font: bold, color: line });
  page.drawText("Click Edit, then Sign, then click inside this box.", {
    x: sigX + 16, y: sigY + 18, size: 11, font, color: muted,
  });

  form.updateFieldAppearances(font);
  return Buffer.from(await doc.save());
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const bytes = await makeSampleFormPdf();
  writeFileSync(outPath, bytes);
  console.log(`wrote ${outPath} (${bytes.length} bytes)`);
}
