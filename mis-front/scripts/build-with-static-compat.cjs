const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const projectRoot = process.cwd();
const nextDir = path.join(projectRoot, ".next");
const staticDir = path.join(nextDir, "static");
const backupDir = path.join(projectRoot, ".next-static-compat-prev");

function removeDir(target) {
  fs.rmSync(target, { recursive: true, force: true });
}

function copyDir(source, target) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.cpSync(source, target, { recursive: true });
}

function mergeMissing(source, target) {
  if (!fs.existsSync(source)) return;

  const sourceStats = fs.statSync(source);
  if (sourceStats.isDirectory()) {
    fs.mkdirSync(target, { recursive: true });
    for (const entry of fs.readdirSync(source)) {
      mergeMissing(path.join(source, entry), path.join(target, entry));
    }
    return;
  }

  if (!fs.existsSync(target)) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(source, target);
  }
}

removeDir(backupDir);

if (fs.existsSync(staticDir)) {
  copyDir(staticDir, backupDir);
  console.log(`Backed up previous static assets to ${path.relative(projectRoot, backupDir)}`);
}

const nextBin = require.resolve("next/dist/bin/next");
const buildResult = spawnSync(process.execPath, [nextBin, "build", "--webpack"], {
  cwd: projectRoot,
  env: process.env,
  stdio: "inherit",
});

if (buildResult.status !== 0) {
  process.exit(buildResult.status ?? 1);
}

if (fs.existsSync(backupDir) && fs.existsSync(staticDir)) {
  mergeMissing(backupDir, staticDir);
  console.log("Merged previous static assets into the new build for cache compatibility.");
}

removeDir(backupDir);
