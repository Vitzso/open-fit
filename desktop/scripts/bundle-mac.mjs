// Builds the OpenFit copy the Mac app ships. A Mac has no Setup script to install packages, so
// node_modules goes inside the app. Run on the architecture being released (native packages).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(desktop, "bundle", "openfit");

/** Copies the committed files and the prebuilt app, exactly as for Windows. */
function bundleOpenFit() {
  execFileSync(process.execPath, [path.join(desktop, "scripts", "bundle.mjs")], { stdio: "inherit" });
}

/** Installs the packages the Mac host runs with (including the Prisma CLI for migrations). */
function installPackages() {
  execFileSync("npm", ["ci"], { cwd: out, stdio: "inherit" });
}

/** Regular files under `dir`, relative to the bundle. Symlinks (node_modules/.bin) are left out. */
function listFiles(dir) {
  return fs.readdirSync(path.join(out, dir), { withFileTypes: true }).flatMap((entry) => {
    const name = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return listFiles(name);
    return entry.isFile() ? [name] : [];
  });
}

/** Adds the packages and the prebuilt app to the installed-files list, so installs and updates copy them. */
function updateManifest() {
  const file = path.join(out, "openfit-files.json");
  const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
  const files = [...new Set([...manifest.files, ...listFiles(".next"), ...listFiles("public"), ...listFiles("node_modules")])];
  fs.writeFileSync(file, JSON.stringify({ ...manifest, architecture: process.arch, files }, null, 1));
}

bundleOpenFit();
installPackages();
updateManifest();
