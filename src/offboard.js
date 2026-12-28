// Admin offboarding: revoke a member's access, and report everything they ever pulled.
import fs from 'node:fs';
import { loadConfig, RemoteRegistry } from './client.js';

async function orgOf(reg, f) {
  const org = f.org || (await reg.request('GET', '/api/whoami')).org;
  if (!org) throw new Error('give --org <org>');
  return org;
}

export async function revokeCmd(args, f) {
  const member = f.user && f.user !== true ? f.user : args[0];
  if (!member) throw new Error('usage: skillhawk revoke --user <token-name|member> [--org o]');
  const reg = new RemoteRegistry(loadConfig());
  const org = await orgOf(reg, f);
  const r = await reg.request('POST', `/api/orgs/${org}/revoke`, { member });
  console.log(`revoked ${r.member} in @${org}: ${r.revoked.length} token(s) disabled. Their next call fails with "access revoked by your org admin".`);
  return r;
}

export function formatReport(h) {
  const L = [`# Offboarding report: ${h.member} (@${h.org})`, ''];
  L.push('## Access', '');
  if (h.tokens.length) h.tokens.forEach((t) => L.push(`- token ${t.id} (${t.name}), created ${t.createdAt.slice(0, 10)}, last used ${t.lastUsedAt?.slice(0, 10) || 'never'}, ${t.revokedAt ? `revoked ${t.revokedAt.slice(0, 19)}Z` : 'STILL ACTIVE'}`));
  else L.push('- no tokens found');
  L.push('', `## Skills held (${h.held.length})`, '');
  if (h.held.length) {
    L.push('| Skill | Version | Times | First | Last | How | Mark |', '| --- | --- | --- | --- | --- | --- | --- |');
    for (const r of h.held) L.push(`| ${r.skill} | ${r.version} | ${r.count} | ${r.first?.slice(0, 10) || ''} | ${r.last?.slice(0, 10) || ''} | ${r.via.join(', ') || 'marked copy'} | ${markLabel(r.fingerprint)} |`);
  } else L.push('This person never pulled a skill.');
  L.push('', 'Copies pulled as files may still sit on their machines until the lease expires (default 7 days, removed by `skillhawk sync`); marks identify a leaked copy.');
  return `${L.join('\n')}\n`;
}

/** Append "knowledge only this person held" from local git repos (--repo path, repeatable). Reads git, not sessions. */
async function knowledgeSection(member, repos) {
  const { soleOwned } = await import('./knowledge.js');
  const L = ['', `## Knowledge only ${member} held (from git history)`, ''];
  let any = false;
  for (const repo of repos) {
    let areas = []; try { areas = soleOwned(repo, member); } catch { /* not a repo */ }
    if (!areas.length) continue;
    any = true;
    L.push(`**${repo}** — ${areas.length} area(s) only they ever committed to. Capture this before access ends:`, '', '| Area | Files | Last change |', '| --- | --- | --- |');
    for (const a of areas.slice(0, 30)) L.push(`| ${a.area} | ${a.soleFiles} | ${a.last?.slice(0, 10) || ''} |`);
    L.push('');
  }
  if (!any) { L.push('No sole-owned areas found in the repo(s) given (good — nothing was single-owner), or the name did not match the git author. Match the git author name, or pass --as.', ''); }
  L.push('Next: run `skillhawk exit-interview ' + member + '` on these areas while they still have time.', '');
  return L.join('\n');
}

export async function offboardCmd(args, f) {
  const member = args[0];
  if (!member) throw new Error('usage: skillhawk offboard <member> [--org o] [--out report.md] [--repo path ...]');
  const reg = new RemoteRegistry(loadConfig());
  const org = await orgOf(reg, f);
  const cut = await reg.request('POST', `/api/orgs/${org}/revoke`, { member });
  let md = formatReport(await reg.request('GET', `/api/orgs/${org}/members/${encodeURIComponent(member)}/holdings`));
  if (cut.stillActive?.length) md += `\n## Check these: access ${member} gave out that still works\n\n${cut.stillActive.map((t) => `- ${t.name} (${t.role}), token ${t.id}, created ${t.createdAt.slice(0, 10)}, last used ${t.lastUsedAt?.slice(0, 10) || 'never'}. Not a colleague? \`skillhawk token revoke ${t.id} --org ${org}\``).join('\n')}\n`;
  const repos = [].concat(f.repo && f.repo !== true ? f.repo : []).flatMap((x) => String(x).split(','));
  if (repos.length) md += await knowledgeSection((f.as && f.as !== true) ? f.as : member, repos);
  if (f.out && f.out !== true) { fs.writeFileSync(f.out, md); console.log(`revoked ${member}; report written to ${f.out}`); } else process.stdout.write(md);
  return md;
}

/** A short, readable mark: the per-person tag and which layers carry it. */
export const markLabel = (fp) => (!fp ? '' : typeof fp === 'object' ? `\`${fp.tag || '?'}\`${fp.layers?.length ? ` (${fp.layers.join(', ')})` : ''}` : `\`${fp}\``);
