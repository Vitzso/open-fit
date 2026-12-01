// SH-004: asking for files and pages that OpenFit never serves but attackers always try.

const SENSITIVE = [
  "/.env", "/.git/", "/.svn/", "/.aws/", "/.ssh/", "/.ds_store", "/.htpasswd", "/wp-admin", "/wp-login",
  "/wp-config", "/xmlrpc.php", "/phpmyadmin", "/actuator", "/server-status", "/phpinfo", "/cgi-bin/",
  "/config.json", "/docker-compose", "/id_rsa", "/backup.sql", "/dump.sql", "/web.config", "/.npmrc",
  "/prisma/", "/openfit.db", "/certs/", "/console", "/debug/pprof", "/vendor/phpunit", "/manager/html",
];
const BACKUP_SUFFIXES = [".bak", ".old", ".orig", ".swp", ".sql", ".db", ".tar.gz", "~"];

/** @type {import("../engine.mjs").Signal} */
export function sensitivePaths(req) {
  const path = req.path.toLowerCase();
  const hit = SENSITIVE.find((item) => path.startsWith(item) || (item.startsWith("/.") && path.includes(item)));
  if (hit) return [{ id: "SH-004", points: 50, reason: `probe of sensitive path ${hit}` }];
  if (BACKUP_SUFFIXES.some((s) => path.endsWith(s))) return [{ id: "SH-004", points: 50, reason: "guess at a backup file" }];
  return [];
}
