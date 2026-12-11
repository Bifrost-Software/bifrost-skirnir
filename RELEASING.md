# Releasing

Skírnir is published on the Visual Studio Marketplace by the publisher `bifrost-software`. VS Code updates installed copies by itself.

## Each release

1. On a branch, set the version: `npm version 0.5.1 --no-git-tag-version`.
2. Add its section to `CHANGELOG.md`. CI fails without it.
3. Open a pull request into `main` and merge it once **CI / passed** is green.

That is all. The **Release** workflow sees a version without a tag, lints, tests, packages, checks the chat against the current T3, publishes, and creates the `v0.5.1` tag and a GitHub release with the `.vsix`. Merges that don't change the version release nothing.

If the T3 check fails, fix `src/live.ts` first: that version of the chat would not work for people on the current T3. If a run fails for a passing reason, run **Release** again from the Actions tab.

## Once, before the first automated release

1. **Publish the first version by hand.** Run `npm run package`, then at <https://marketplace.visualstudio.com/manage> choose **New extension → Visual Studio Code** and upload the `.vsix`.
2. **Add a Trusted Publishing policy** on the publisher's **Trusted Publishing** tab:

   | Field | Value |
   |---|---|
   | Policy name | `Release workflow` |
   | Repository owner | `Bifrost-Software` |
   | Repository | `bifrost-skirnir` |
   | Workflow | `release.yml` |
   | Environment | `marketplace` |

3. **Turn publishing on:** `gh variable set MARKETPLACE_PUBLISH --body true`

No access token is created or stored: GitHub proves to the Marketplace which workflow is running.

## Repository rules

The rules are kept in `.github/rulesets/`. GitHub doesn't read them from there; apply a changed file yourself:

```powershell
gh api repos/Bifrost-Software/bifrost-skirnir/rulesets --method POST --input .github/rulesets/main.json
gh api repos/Bifrost-Software/bifrost-skirnir/rulesets --method POST --input .github/rulesets/version-tags.json
```

- `main` takes changes only through a pull request with **passed** green. No force pushes, no deletion, linear history. No review is required, because a single maintainer can't approve their own pull request.
- `v*` tags can't be moved or deleted.
- The `marketplace` environment only accepts runs from `main`.
