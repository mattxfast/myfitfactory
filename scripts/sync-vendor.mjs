import {readFile, writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";

const root = new URL("../", import.meta.url);
const zxing = new URL("node_modules/zxing-wasm/", root);
const target = new URL("public/vendor/zxing-wasm/", root);
const {version} = JSON.parse(await readFile(new URL("package.json", zxing), "utf8"));
const files = [
  ["dist/iife/reader/index.js", "zxing-reader.js"],
  ["dist/reader/zxing_reader.wasm", "zxing_reader.wasm"],
  ["LICENSE", "LICENSE"],
];
const check = process.argv.includes("--check");
for (const [source, name] of files) {
  const data = await readFile(new URL(source, zxing));
  const destination = new URL(name, target);
  if (!check) await writeFile(destination, data);
  else if (!data.equals(await readFile(destination))) {
    throw new Error(`${name} diffère de zxing-wasm ${version}. Lancez npm run vendor:sync.`);
  }
}
const notice = new URL("NOTICE.txt", target);
const oldNotice = await readFile(notice, "utf8");
const newNotice = oldNotice.replace(/^zxing-wasm \S+/, `zxing-wasm ${version}`);
if (!check) await writeFile(notice, newNotice);
else if (oldNotice !== newNotice) throw new Error("La notice doit être synchronisée avec la version de zxing-wasm.");

const xlsx = await readFile(new URL("public/vendor/xlsx.full.min.js", root));
const {sha256} = JSON.parse(await readFile(new URL("public/vendor/sheetjs.json", root), "utf8"));
if (createHash("sha256").update(xlsx).digest("hex") !== sha256) {
  throw new Error("Le fichier SheetJS diffère de l’empreinte déclarée.");
}
