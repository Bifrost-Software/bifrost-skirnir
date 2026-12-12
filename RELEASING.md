# Releasing

Skírnir is published on the Visual Studio Marketplace by the publisher `bifrost-software`, and on Open VSX for Cursor, VSCodium and similar editors. Both update installed copies by themselves.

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

## Open VSX, once

Open VSX is a separate store with its own account. Publishing there is off until you do this:

1. Sign in at <https://open-vsx.org> with GitHub, and link an Eclipse Foundation account (<https://accounts.eclipse.org>), under **Settings → Linked accounts**.
2. Under **Settings → Publisher Agreement**, sign the Open VSX Publisher Agreement.
3. Under **Settings → Access Tokens**, create a token, and keep it for step 5.
4. Create the namespace once: `npx ovsx create-namespace bifrost-software --pat <token>`. To show it as yours, claim ownership of it through the link on the namespace's page.
5. Store the token as a secret of a GitHub environment limited to `main`:

   ```powershell
   gh api repos/Bifrost-Software/bifrost-skirnir/environments/open-vsx --method PUT --input - <<< '{"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}'
   gh api repos/Bifrost-Software/bifrost-skirnir/environments/open-vsx/deployment-branch-policies --method POST -f name=main -f type=branch
   gh secret set OVSX_PAT --env open-vsx
   ```

   `gh secret set` asks for the token, so it never lands in your shell history.
6. Turn publishing on: `gh variable set OPEN_VSX_PUBLISH --body true`

Open VSX has no Trusted Publishing, so this one release step does use a stored token. It is only readable by runs on `main`.

## Repository rules

The rules are kept in `.github/rulesets/`. GitHub doesn't read them from there; apply a changed file yourself:

```powershell
gh api repos/Bifrost-Software/bifrost-skirnir/rulesets --method POST --input .github/rulesets/main.json
gh api repos/Bifrost-Software/bifrost-skirnir/rulesets --method POST --input .github/rulesets/version-tags.json
```

- `main` takes changes only through a pull request with **passed** green. No force pushes, no deletion, linear history. No review is required, because a single maintainer can't approve their own pull request.
- `v*` tags can't be moved or deleted.
- The `marketplace` and `open-vsx` environments only accept runs from `main`.
