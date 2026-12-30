/**
 * Pure helpers for existing-tenant migration target validation and discovery.
 * Kept dependency-free so the CLI runner and unit tests can share the exact
 * same normalization/validation rules.
 */

export function normalizeRequestedMigrations(values) {
  return (values ?? [])
    .flatMap((value) => String(value || '').split(','))
    .map((value) => value.trim().replace(/\.sql$/i, ''))
    .filter(Boolean);
}

export function validateRequestedMigrations(requested, targets) {
  const supported = new Set(targets);
  for (const name of requested) {
    if (!supported.has(name)) {
      throw new Error(
        `Unsupported existing-tenant migration: ${name}. Supported: ${targets.join(', ')}.`,
      );
    }
  }
  return requested;
}

export function migrationNameFromFile(fileName) {
  return String(fileName).replace(/\.sql$/i, '');
}

/**
 * Validate that the bundled tenant migration directory has a SQL file for
 * every supported target and that the supported order matches numeric order.
 * Extra historical files (pre-018) are allowed; extra post-018 files are
 * reported so a newly added migration cannot silently escape the runner list.
 */
export function discoverTenantMigrationFiles(targets, fileNames) {
  const allFiles = [...fileNames].filter((name) => name.endsWith('.sql')).sort();
  const allNames = new Set(allFiles.map(migrationNameFromFile));
  const targetSet = new Set(targets);
  const missingTargets = targets.filter((name) => !allNames.has(name));
  const untrackedMigrations = allFiles
    .map(migrationNameFromFile)
    .filter((name) => {
      const version = Number(name.slice(0, 3));
      return Number.isFinite(version) && version >= 18 && !targetSet.has(name);
    });
  const orderedTargets = targets.every((name, index) => {
    if (index === 0) return true;
    return Number(targets[index - 1].slice(0, 3)) < Number(name.slice(0, 3));
  });
  return {
    allFiles,
    missingTargets,
    untrackedMigrations,
    orderedTargets,
    ok: missingTargets.length === 0 && untrackedMigrations.length === 0 && orderedTargets,
  };
}
