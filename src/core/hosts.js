'use strict';

/** The services GitHats knows. Host keys are the ones each service publishes. */
const HOSTS = {
  'github.com': {
    name: 'GitHub', aliases: 'github.com ssh.github.com', login: /^[A-Za-z0-9][A-Za-z0-9_-]{0,38}$/,
    hostKey: 'github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl',
    links: {
      keys: 'https://github.com/settings/ssh/new', emails: 'https://github.com/settings/emails',
      tokens: 'https://github.com/settings/tokens/new?scopes=repo,workflow&description=GitHats',
    },
  },
  'gitlab.com': {
    name: 'GitLab', aliases: 'gitlab.com altssh.gitlab.com', login: /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,254}$/,
    hostKey: 'gitlab.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAfuCHKVTjquxvt6CM6tdG4SLp1Btn/nOeHHE5UOzRdf',
    links: {
      keys: 'https://gitlab.com/-/user_settings/ssh_keys', emails: 'https://gitlab.com/-/profile/emails',
      tokens: 'https://gitlab.com/-/user_settings/personal_access_tokens?name=GitHats&scopes=read_user,read_repository,write_repository',
    },
  },
  'bitbucket.org': {
    name: 'Bitbucket', aliases: 'bitbucket.org altssh.bitbucket.org', login: /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,61}$/,
    hostKey: 'bitbucket.org ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIIazEu89wgQZ4bqs3d63QSMzYVa0MuJ2e2gKTKqu+UUO',
    links: {
      keys: 'https://bitbucket.org/account/settings/ssh-keys/', emails: 'https://bitbucket.org/account/settings/email/',
      tokens: 'https://id.atlassian.com/manage-profile/security/api-tokens',
    },
  },
};
const SSH_HOSTS = Object.fromEntries(Object.entries(HOSTS).flatMap(([id, h]) => h.aliases.split(' ').map((a) => [a, id])));

function host(id) {
  if (!Object.hasOwn(HOSTS, id)) throw new Error('GitHats does not support that service.');
  return HOSTS[id];
}

/** Read a remote or pasted address. Never returns a password found in it. */
function parseRemote(input) {
  const url = String(input).trim();
  const web = /^https?:\/\/(?:([^@/:]*)(:[^@/]*)?@)?(?:www\.)?([a-z.]+)\/([^?#]+)/i.exec(url);
  const ssh = !web && (/^ssh:\/\/(?:[^@/]+@)?([a-z.]+)(?::\d+)?\/(.+)$/i.exec(url) || /^(?:[^@/\s]+@)([a-z.]+):(.+)$/i.exec(url));
  const id = web ? web[3].toLowerCase() : ssh && SSH_HOSTS[ssh[1].toLowerCase()];
  if (!id || !Object.hasOwn(HOSTS, id)) return null;
  let slug = (web ? web[4] : ssh[2]).split('/-/')[0].replace(/\/+$/, '').replace(/\.git$/, '');
  // Pages inside a project, like /tree/main. GitLab projects can be nested, so keep all of theirs.
  if (id !== 'gitlab.com') slug = slug.split('/').slice(0, 2).join('/').replace(/\.git$/, '');
  const parts = slug.split('/');
  if (parts.length < 2 || parts.some((p) => !/^[\w.-]+$/.test(p) || /^\.+$/.test(p) || p.startsWith('-'))) return null;
  const user = web?.[1] || null;
  return { host: id, slug, ssh: !web, user, secret: Boolean(web?.[2]) || /^(gh[a-z]_|github_pat_|glpat-|ATATT)/.test(user || '') };
}

module.exports = { HOSTS, host, parseRemote };
