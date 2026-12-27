export function formatBuildStamp(version: string, sha: string): string {
  const cleanVersion = version.trim().replace(/^v/i, '') || '0.0.0';
  const cleanSha = sha.trim() || 'dev';
  return `Build v${cleanVersion} · ${cleanSha}`;
}

export function getBuildStamp(): string {
  return formatBuildStamp(__APP_VERSION__, __GIT_SHA__);
}
