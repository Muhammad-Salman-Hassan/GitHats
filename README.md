# GitHats

Use several GitHub, GitLab and Bitbucket accounts on one computer, and always commit as the right one. For Windows and macOS.

![The Accounts page, showing the account in use and a button to switch to another](docs/screenshot.png)

![The History page, showing the commit graph, branches and uncommitted changes](docs/history.png)

![The Insights view, showing commits per week and an activity calendar](docs/insights.png)

- **See your history as a graph.** Every branch, merge and tag, with each commit's author, files and changes. Search by message, author or ID.
- **See it as charts.** Commits over time, an activity calendar, lines added and removed, working hours, people, most changed files and branches. Click any of them to see the commits behind it.
- **Do your Git work there too.** Commit whole files or single lines, push, pull, fetch, branch, merge, rebase, cherry-pick, revert, reset, tag and stash, and resolve conflicts.
- **Look closer.** See every version of a file, who wrote each line, and how two branches differ.
- **Tidy and recover.** Reorder, rename, join or delete recent commits, and find commits you thought were lost.
- **Switch in one click**, from the window or the tray icon. Name, email and sign-in change together.
- **Set an account per folder.** Everything in `D:\Work` commits as your work account, with no switching.
- **Give each account its own SSH key.** Create it, copy it, test it, and sign your commits so they show as Verified.
- **Clone as the right account.** Paste an address, pick an account, and the new folder keeps using it.
- **Stop mistakes.** An optional guard blocks commits and pushes made with the wrong email.
- **Check your repositories.** Find the ones that commit with the wrong name or email, and fix them. See what is unsaved or not pushed yet, and find old commits made with another email.
- **See who is signed in.** GitHats tells you when a sign-in stops working, before a push fails.

## Requirements

- [Git](https://git-scm.com/downloads) 2.35 or newer
- [Git Credential Manager](https://github.com/git-ecosystem/git-credential-manager) for browser sign-in. Git for Windows includes it. On macOS: `brew install --cask git-credential-manager`

## What it changes on your computer

| What | Where |
| --- | --- |
| Active account: `user.name`, `user.email`, the username for each service, `core.sshCommand` if an account has an SSH key, and the signing settings if you turn on Verified commits | your global Git config |
| Folder rules, as standard Git `includeIf` entries | your global Git config |
| If you turn on the guard: `core.hooksPath` and a `[githats]` section | your global Git config |
| Account list, per-account settings, and the last 20 backups of your Git config | `~/.githats` |
| SSH keys you create, without a passphrase | `~/.ssh/githats_<username>` |
| Only when you press **Fix**: the saved name, email and remote username of that repository | the repository's `.git/config`, with a copy beside it |

GitHats never stores passwords or tokens. Sign-ins stay in Git's own credential store. To check a sign-in, it asks Git to look for a project that does not exist, so Git handles the token and GitHats never sees it. It contacts only GitHub, GitLab and Bitbucket, and has no analytics.

The guard uses `core.hooksPath`, and passes every call on to the project's own hooks. Projects that set their own hooks path, such as those using Husky, are not covered. `reference-transaction` and `post-index-change` hooks do not run while the guard is on, and the `pre-commit` tool will not install into a project until you turn it off.

GitLab and Bitbucket accounts sign in with an access token or SSH.

To undo everything, use **Settings > Remove GitHats from Git**.

## Develop

Needs Node.js 22.12 or newer.

```sh
npm install
npm start
npm test         # Git logic, in throwaway folders
npm run test:ui  # drives the real window; screenshots go to test/output
npm run dist     # finished apps go to exe/
```

`src/core` holds the logic and does not depend on Electron. `src/main` is the app process and tray. `src/ui` is the window, in plain HTML, CSS and JavaScript with no build step.

On Windows, run `npm run dist` from a short path such as `C:\dev\githats`; the installer tool fails on very long ones.

### Release

1. Raise `version` in `package.json`, commit, and push a matching tag such as `v0.3.1`.
2. GitHub Actions builds the installers and puts them in a draft release.
3. Publish the draft. Installed Windows copies then update themselves; portable and Mac copies show a download link.

Only copies built by that workflow can update. The apps are not code-signed, so Windows and macOS warn on first launch.

Tests point Git at a temporary config, so they do not touch your accounts. Please add one with any change to `src/core`.

## Licence

[MIT](LICENSE). The bundled fonts, Bricolage Grotesque and Figtree, use the SIL Open Font License (see `assets/fonts`). GitHats is not affiliated with GitHub.
