'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { dataDir } = require('./paths');

// core.hooksPath replaces a repository's own hooks folder, so every hook that a
// project may have needs a stand-in here that passes the call on. Two are left
// out because Git runs them many times per command: reference-transaction and
// post-index-change.
const HOOKS = ['applypatch-msg', 'pre-applypatch', 'post-applypatch', 'pre-commit', 'pre-merge-commit',
  'prepare-commit-msg', 'commit-msg', 'post-commit', 'pre-rebase', 'post-checkout', 'post-merge', 'pre-push',
  'pre-auto-gc', 'post-rewrite', 'sendemail-validate', 'pre-receive', 'update', 'post-receive', 'post-update'];

// macOS runs this with bash 3.2, which cannot read a case pattern inside $(...).
const SCRIPT = `#!/bin/sh
# Written by GitHats. Stops commits made as the wrong account, then runs the
# project's own hook. Turn it off in GitHats > Settings.
name=$(basename "$0")
want=$(git config --get githats.email)
input=
[ "$name" = pre-push ] && input=$(cat)

if [ -n "$want" ]; then
  case "$name" in
  pre-commit|pre-merge-commit)
    now=$(git var GIT_COMMITTER_IDENT 2>/dev/null | sed 's/.*<\\(.*\\)>.*/\\1/')
    if [ "$(printf %s "$now" | tr A-Z a-z)" != "$(printf %s "$want" | tr A-Z a-z)" ]; then
      echo "GitHats stopped this commit: it would use \${now:-no email}, but this folder uses $want." >&2
      echo "Fix it in GitHats > Repositories. To commit anyway, add --no-verify." >&2
      exit 1
    fi ;;
  pre-push)
    bad=$(printf '%s\\n' "$input" | while read -r _ sha _ _; do
      [ -z "$(printf %s "$sha" | tr -d 0)" ] || git log --format='%h %ae' "$sha" --not --remotes
    done | WANT="$want" MINE="$(git config --get-all githats.mine)" awk '
      BEGIN { n = split(tolower(ENVIRON["MINE"]), a, "\\n"); for (i = 1; i <= n; i++) mine[a[i]] = 1; delete mine[tolower(ENVIRON["WANT"])] }
      (tolower($2) in mine) && !seen[$1]++ { print "  " $1 "  " $2 }')
    if [ -n "$bad" ]; then
      echo "GitHats stopped this push. This folder uses $want, but these commits were made with another of your accounts:" >&2
      printf '%s\\n' "$bad" | head -n 10 >&2
      echo "To push anyway, add --no-verify." >&2
      exit 1
    fi ;;
  esac
fi

hooks=$(git config --type=path --get githats.hookspath)
[ -n "$hooks" ] || hooks=$(git rev-parse --git-common-dir)/hooks
[ -x "$hooks/$name" ] || exit 0
if [ "$name" = pre-push ]; then
  if [ -n "$input" ]; then printf '%s\\n' "$input"; fi | "$hooks/$name" "$@"
  exit $?
fi
exec "$hooks/$name" "$@"
`;

const hooksDir = () => path.join(dataDir(), 'hooks');
function install() {
  fs.mkdirSync(hooksDir(), { recursive: true });
  for (const name of HOOKS) fs.writeFileSync(path.join(hooksDir(), name), SCRIPT, { mode: 0o755 });
  return hooksDir();
}

module.exports = { install, hooksDir };
