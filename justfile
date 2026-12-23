check:
    pnpm check

test *args:
    pnpm test {{args}}

# Do the tests still protect the library? See dev_docs/verification.md.
test-integrity base="origin/main":
    base="$(git merge-base HEAD {{base}})" && node scripts/test-integrity.mjs --base "$base"

fmt:
    pnpm format

bundle:
    pnpm bundle
