# Releasing

Skírnir is published on the Visual Studio Marketplace by the publisher `bifrost-software`.

## Once, before the first automated release

1. **Make the repository public.** The Marketplace loads the README's images and links from it.
2. **Publish the first version by hand.** Run `npm run package`, then at <https://marketplace.visualstudio.com/manage> choose **New extension → Visual Studio Code** and upload the `.vsix`.
3. **Add a Trusted Publishing policy** on the publisher's **Trusted Publishing** tab:

   | Field | Value |
   |---|---|
   | Policy name | `Release workflow` |
   | Repository owner | `Bifrost-Software` |
   | Repository | `bifrost-skirnir` |
   | Workflow | `release.yml` |
   | Environment | leave empty |

   While a repository is private, the workflow has to run within 48 hours of creating the policy.

No access token is created or stored: GitHub proves to the Marketplace which workflow is running.

## Each release

1. Set the version: `npm version 0.5.1 --no-git-tag-version`.
2. Add its section to `CHANGELOG.md`.
3. Commit and push to `main`, and wait for **CI** to pass.
4. Tag and push the tag:

   ```powershell
   git tag v0.5.1
   git push origin v0.5.1
   ```

The **Release** workflow checks that the tag matches `package.json`, lints, tests, packages, checks the chat against the current T3, publishes, and creates a GitHub release with the `.vsix`.

If the T3 check fails, fix `src/live.ts` before releasing: that version of the chat would not work for people on the current T3.
