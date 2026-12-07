# Changesets

Only the published SDK (`holler-sdk`) is versioned this way. After changing it, run
`bunx changeset` and describe the change; `bunx changeset version` then bumps the
version and writes `packages/sdk/CHANGELOG.md`. The server is versioned by release
tags and the root `CHANGELOG.md`.
