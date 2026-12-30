#!/usr/bin/env node
/**
 * Mirrors all public, non-archived repositories from a GitHub organization to a CNB group.
 * - Creates missing repositories on CNB as `public`.
 * - Syncs only each repository's default branch (never pushes tags or other branches).
 * - Never touches private or archived repositories, even when ONLY_REPO is provided.
 *
 * Env:
 *   CNB_TOKEN     Required CNB PAT (`group-resource:rw,repo-code:rw`).
 *   GITHUB_TOKEN  Optional GitHub token to raise API rate limits.
 *   GH_ORG        Source GitHub organization (default: Lithe-IDEA).
 *   CNB_GROUP     Target CNB group slug (default: lithe-idea).
 *   ONLY_REPO     Optional single repository name to sync.
 */

import { execFile as execFileCb } from 'node:child_process';
import { appendFile, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFile = promisify(execFileCb);

const GH_API = 'https://api.github.com';
const CNB_API = 'https://api.cnb.cool';
const CNB_WEB = 'https://cnb.cool';

const token = (process.env.CNB_TOKEN || '').trim();
const ghToken = (process.env.GITHUB_TOKEN || '').trim();
const ghOrg = (process.env.GH_ORG || 'Lithe-IDEA').trim();
const cnbGroup = (process.env.CNB_GROUP || 'lithe-idea').trim();
const onlyRepo = (process.env.ONLY_REPO || '').trim();

if (!token) {
  console.error('CNB_TOKEN is required.');
  process.exit(1);
}

const basicAuth = Buffer.from(`cnb:${token}`, 'utf8').toString('base64');

function redact(text) {
  let out = String(text ?? '');
  if (token) out = out.replaceAll(token, '***');
  if (basicAuth) out = out.replaceAll(basicAuth, '***');
  return out;
}

function cnbGitEnv() {
  return {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: `http.${CNB_WEB}/.extraheader`,
    GIT_CONFIG_VALUE_0: `Authorization: Basic ${basicAuth}`,
  };
}

function ghGitEnv() {
  return {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
  };
}

async function listPublicOrgRepos() {
  const repos = [];
  for (let page = 1; ; page += 1) {
    const url = `${GH_API}/orgs/${encodeURIComponent(ghOrg)}/repos?type=public&per_page=100&page=${page}`;
    const headers = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'lithe-cnb-org-sync',
    };
    if (ghToken) {
      headers.Authorization = `Bearer ${ghToken}`;
    }
    const res = await fetch(url, { headers });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`GitHub API ${url} failed (${res.status}): ${body.slice(0, 300)}`);
    }
    const batch = await res.json();
    if (!Array.isArray(batch)) {
      throw new Error(`Unexpected GitHub API response for page ${page}`);
    }
    for (const r of batch) {
      if (!r.private && !r.archived && !r.disabled && r.default_branch) {
        repos.push({
          name: r.name,
          description: (r.description || '').replace(/\s+/g, ' ').trim().slice(0, 200),
          defaultBranch: r.default_branch,
        });
      }
    }
    if (batch.length < 100) break;
  }

  repos.sort((a, b) => a.name.localeCompare(b.name));

  if (onlyRepo) {
    const found = repos.find((r) => r.name === onlyRepo);
    if (!found) {
      throw new Error(`Repository "${onlyRepo}" not found among public non-archived repos in ${ghOrg}.`);
    }
    return [found];
  }
  return repos.filter((r) => r.name !== '.github');
}

async function ensureCnbRepo(repo) {
  const cnbHeaders = {
    Accept: 'application/json',
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
  const checkUrl = `${CNB_API}/${cnbGroup}/${repo.name}`;
  const checkRes = await fetch(checkUrl, { method: 'GET', headers: cnbHeaders });
  if (checkRes.ok) {
    return false;
  }
  if (checkRes.status !== 404) {
    const body = await checkRes.text();
    throw new Error(redact(`CNB check repo ${repo.name} failed (${checkRes.status}): ${body.slice(0, 300)}`));
  }

  const createUrl = `${CNB_API}/${cnbGroup}/-/repos`;
  const createRes = await fetch(createUrl, {
    method: 'POST',
    headers: cnbHeaders,
    body: JSON.stringify({
      name: repo.name,
      description: repo.description,
      visibility: 'public',
    }),
  });
  if (createRes.status === 200 || createRes.status === 201 || createRes.status === 409) {
    return createRes.status !== 409;
  }
  const body = await createRes.text();
  throw new Error(redact(`CNB create repo ${repo.name} failed (${createRes.status}): ${body.slice(0, 300)}`));
}

async function lsRemoteHead(remoteUrl, branch, env) {
  const { stdout } = await execFile('git', ['ls-remote', remoteUrl, `refs/heads/${branch}`], {
    env,
    maxBuffer: 1024 * 1024,
  });
  const line = stdout.trim().split('\n')[0] || '';
  const sha = line.split(/\s+/)[0] || '';
  return /^[0-9a-f]{40}$/.test(sha) ? sha : '';
}

async function syncRepo(repo) {
  const branch = repo.defaultBranch;
  const ghRemote = `https://github.com/${ghOrg}/${repo.name}.git`;
  const cnbRemote = `${CNB_WEB}/${cnbGroup}/${repo.name}.git`;

  let ghSha = '';
  try {
    ghSha = await lsRemoteHead(ghRemote, branch, ghGitEnv());
  } catch (err) {
    throw new Error(redact(`git ls-remote GitHub ${repo.name} failed: ${err.stderr || err.message}`));
  }
  if (!ghSha) {
    return { repo: repo.name, branch, commit: '-', result: 'skipped (empty)' };
  }

  const created = await ensureCnbRepo(repo);

  let cnbSha = '';
  if (!created) {
    try {
      cnbSha = await lsRemoteHead(cnbRemote, branch, cnbGitEnv());
    } catch (err) {
      throw new Error(redact(`git ls-remote CNB ${repo.name} failed: ${err.stderr || err.message}`));
    }
    if (cnbSha === ghSha) {
      return { repo: repo.name, branch, commit: ghSha.slice(0, 8), result: 'up-to-date' };
    }
  }

  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'cnb-org-sync-'));
  try {
    await execFile(
      'git',
      ['clone', '--single-branch', '--branch', branch, ghRemote, tmpDir],
      { env: ghGitEnv(), maxBuffer: 8 * 1024 * 1024 },
    );
    await execFile(
      'git',
      ['-C', tmpDir, 'push', '--force', cnbRemote, `HEAD:refs/heads/${branch}`],
      { env: cnbGitEnv(), maxBuffer: 8 * 1024 * 1024 },
    );
  } catch (err) {
    throw new Error(redact(`git sync ${repo.name} failed: ${err.stderr || err.message}`));
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }

  return {
    repo: repo.name,
    branch,
    commit: ghSha.slice(0, 8),
    result: created ? 'created + synced' : 'synced',
  };
}

async function main() {
  const repos = await listPublicOrgRepos();
  console.log(`Found ${repos.length} public non-archived repo(s) in ${ghOrg} to sync to ${cnbGroup}.`);

  const rows = [];
  let failures = 0;

  for (const repo of repos) {
    process.stdout.write(`==> ${repo.name} (${repo.defaultBranch}) ... `);
    try {
      const row = await syncRepo(repo);
      rows.push(row);
      console.log(`${row.result} (${row.commit})`);
    } catch (err) {
      failures += 1;
      const msg = redact(err.message || String(err)).replace(/\s+/g, ' ').slice(0, 240);
      rows.push({ repo: repo.name, branch: repo.defaultBranch, commit: '-', result: `FAILED: ${msg}` });
      console.log(`FAILED: ${msg}`);
    }
  }

  const lines = [
    '### CNB Public Org Sync Summary',
    '',
    '| Repo | Branch | Commit | Result |',
    '| --- | --- | --- | --- |',
    ...rows.map((r) => `| \`${r.repo}\` | \`${r.branch}\` | \`${r.commit}\` | ${r.result} |`),
    '',
  ];
  const summary = `${lines.join('\n')}\n`;
  console.log(`\n${summary}`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    await appendFile(process.env.GITHUB_STEP_SUMMARY, summary, 'utf8');
  }

  if (failures > 0) {
    console.error(`${failures} repository sync(s) failed.`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(redact(err.stack || err.message || String(err)));
  process.exit(1);
});
