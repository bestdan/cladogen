check:
    pnpm check

test *args:
    pnpm test {{args}}

# Do the tests still protect the library? See dev_docs/verification.md.
test-integrity base="origin/main":
    node scripts/test-integrity.mjs --base "$(git merge-base HEAD {{base}})"

fmt:
    pnpm format

bundle:
    pnpm bundle
