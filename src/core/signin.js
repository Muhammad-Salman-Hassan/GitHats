'use strict';
const { run, git } = require('./run');

const { HOSTS, host } = require('./hosts');

const LOGIN = HOSTS['github.com'].login;

async function api(url, headers = {}) {
  const service = host(new URL(url).hostname.replace(/^api\./, '')).name;
  let res;
  try {
    res = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'GitHats', ...headers }, signal: AbortSignal.timeout(10000) });
  } catch {
    throw new Error(`Could not reach ${service}. Check your internet connection.`);
  }
  if (res.status === 401) throw new Error(`${service} did not accept that token.`);
  if (res.status === 403) throw new Error(`${service} says this token is missing a permission. Check the list under the token field.`);
  if (!res.ok) throw new Error(`${service} answered with an error (${res.status}).`);
  return res.json();
}

// Private addresses still link commits to the account.
const fromGitHub = (u) => ({ host: 'github.com', login: u.login, name: u.name || u.login, avatar: u.avatar_url || null,
  email: u.email || `${u.id}+${u.login}@users.noreply.github.com` });
const fromGitLab = (u) => ({ host: 'gitlab.com', login: u.username, name: u.name || u.username, avatar: u.avatar_url || null,
  email: u.commit_email || u.email || `${u.id}-${u.username}@users.noreply.gitlab.com` });

/** Public profile, used to prefill the form. Falls back to just the username. */
async function lookup(login, service = 'github.com') {
  const { name, login: valid } = host(service);
  if (!valid.test(login)) throw new Error(`That is not a valid ${name} username.`);
  try {
    if (service === 'github.com') return fromGitHub(await api(`https://api.github.com/users/${encodeURIComponent(login)}`));
    if (service === 'gitlab.com') {
      const [user] = await api(`https://gitlab.com/api/v4/users?username=${encodeURIComponent(login)}`);
      if (user) return fromGitLab(user);
    }
  } catch { /* fill it in by hand */ }
  return { host: service, login, name: login, email: '', avatar: null };
}

/** Check a token, then hand it to git's own credential store. GitHats keeps no copy. */
async function saveToken(token, service = 'github.com', email = '') {
  const { name } = host(service);
  if (!/^[\x21-\x7e]{20,400}$/.test(token)) throw new Error(`That does not look like a ${name} token.`);
  let profile;
  if (service === 'github.com') profile = fromGitHub(await api('https://api.github.com/user', { Authorization: `Bearer ${token}` }));
  else if (service === 'gitlab.com') profile = fromGitLab(await api('https://gitlab.com/api/v4/user', { 'PRIVATE-TOKEN': token }));
  else {
    if (!/^[^\s@:]+@[^\s@:]+$/.test(email)) throw new Error('Enter the email of your Atlassian account.');
    const u = await api('https://api.bitbucket.org/2.0/user', { Authorization: `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}` });
    profile = { host: service, login: u.username, name: u.display_name || u.username, email, avatar: null };
  }
  if (!host(service).login.test(profile.login || '')) throw new Error(`${name} did not say which account this token belongs to.`);
  await storeToken(service, profile.login, token);
  return profile;
}

const bitbucket = ['-c', 'credential.https://bitbucket.org.provider=generic'];
const quiet = { GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };

async function storeToken(service, login, token) {
  const helper = await git(['config', '--get-all', 'credential.helper'], { okCodes: [0, 1] });
  if (!helper.stdout.trim()) throw new Error('Git has nowhere to store the token. Install Git Credential Manager first.');
  await git([...bitbucket, 'credential', 'approve'], { env: quiet },
    `protocol=https\nhost=${service}\nusername=${login}\npassword=${token}\n\n`);
}

/**
 * Is this account still signed in? Asks for a project that does not exist: the
 * service checks the sign-in first, then answers "not found". Git handles the
 * token itself. The helper only ever reads, so a failed check cannot delete a
 * saved sign-in.
 */
async function status(account) {
  const readOnly = '!f() { test "$1" = get && env -u GIT_CONFIG_PARAMETERS git -c credential.https://bitbucket.org.provider=generic credential fill; }; f';
  const r = await run('git', ['-c', 'credential.helper=', '-c', `credential.helper=${readOnly}`, 'ls-remote',
    `https://${account.login}@${account.host}/${account.login}/githats-sign-in-check-${account.id.slice(0, 8)}.git`], { env: { ...quiet, LC_ALL: 'C' }, timeout: 20000 });
  if (/could not read (Password|Username)|prompts disabled/i.test(r.stderr)) return 'out';
  if (/may not have access/i.test(r.stderr)) return 'saved';
  if (/Authentication failed|Access denied|Invalid username/i.test(r.stderr)) return 'expired';
  if (/not found|could not be found/i.test(r.stderr)) return 'in';
  return 'unknown';
}

/* ---- Git Credential Manager (bundled with Git for Windows) ---- */

async function managerVersion() {
  const r = await run('git', ['credential-manager', '--version']).catch(() => null);
  return r?.code === 0 ? r.stdout.trim().split('+')[0] : null;
}

async function signedIn() {
  const r = await run('git', ['credential-manager', 'github', 'list']).catch(() => null);
  return r?.code === 0 ? r.stdout.split(/\r?\n/).map((s) => s.trim()).filter((s) => LOGIN.test(s)) : [];
}

/** Opens the browser and waits. Returns the accounts signed in afterwards, new ones first. */
async function signIn({ login, signal } = {}) {
  const before = await signedIn();
  const args = ['credential-manager', 'github', 'login', '--browser'];
  if (login) args.push('--username', login, '--force');
  const r = await run('git', args, { timeout: 5 * 60 * 1000, signal });
  if (r.code !== 0) throw new Error(r.stderr.trim().replace(/^fatal:\s*/, '') || 'Sign-in was not completed.');
  const after = await signedIn();
  return { added: after.filter((l) => !before.includes(l)), all: after };
}

async function signOut(login, service = 'github.com') {
  if (service !== 'github.com') {
    await git([...bitbucket, 'credential', 'reject'], { env: quiet }, `protocol=https\nhost=${service}\nusername=${login}\n\n`);
    return;
  }
  const r = await run('git', ['credential-manager', 'github', 'logout', login]);
  if (r.code !== 0) throw new Error(r.stderr.trim() || `Could not sign ${login} out.`);
}

module.exports = { lookup, saveToken, storeToken, status, managerVersion, signedIn, signIn, signOut };
