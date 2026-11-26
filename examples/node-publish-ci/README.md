# Node publish CI example

A manifest and the `danboru` CLI wired into GitHub Actions: validate on every pull request, fail on breaking changes against the last published manifest, and publish on `main` with the app secret from a CI secret.

```bash
npm install
npm run validate        # strict validation
npm run diff            # against published/manifest.json
npm run hash            # the idempotency hash
npm run publish:dry     # checks the manifest and images, sends nothing
```

`npm run publish:staging` needs `GJ_APP_KEY`, `GJ_ENDPOINT`, `GJ_API_KEY` and `GJ_APP_SECRET` in the environment. The secret never appears in a command line, a log or a build; see `danboru/docs/publishing.md`.

`.github/workflows/publish-manifest.yml` is a template: copy it into your game repository.
