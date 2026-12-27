# AGENTS.md

Before acting, and before reviewing a pull request, read the index of the shared
tensor4all agent rules with exactly this command:

```sh
gh api repos/tensor4all/tensor4all-agent-rules/contents/rules/index.md -H 'Accept: application/vnd.github.raw'
```

Then load only the rule files the task needs. Without network access, read the
same file from a local clone next to this one
(`../tensor4all-agent-rules/rules/index.md`). If the command fails, stop and say
so; do not silently fall back to another source.

[`.github/README.md`](.github/README.md) describes what this repository provides
to the organization. This file applies to this repository only: GitHub does not
use it as a default for the others.
