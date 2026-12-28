check:
    pnpm check

test *args:
    pnpm test {{args}}

# Do the tests still protect the library? See dev_docs/verification.md.
test-integrity base="origin/main":
    base="$(git merge-base HEAD {{base}})" && node scripts/test-integrity.mjs --base "$base"

# Did a change to the tests lose a check? See dev_docs/verification.md.
lost-checks base="origin/main":
    base="$(git merge-base HEAD {{base}})" && node scripts/lost-checks.mjs all --base "$base"

# Does a review of a change to the tests hold up? See dev_docs/verification.md.
test-review review *args:
    node scripts/test-review.mjs {{review}} {{args}}

# The tests of `lost-checks`. CI runs them when it changes.
test-lost-checks:
    node --test scripts/lost-checks.test.mjs

fmt:
    pnpm format

bundle:
    pnpm bundle
