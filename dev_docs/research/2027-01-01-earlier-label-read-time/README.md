---
created: 2027-01-01
question: "What does matching earlier labels cost on a rainfall read?"
feeds: ../../decisions/2027-01-01-keep-earlier-labels-in-the-contract.md
---

# Read time with earlier labels

The [measurement](references/measure.mjs) reads one rainfall output and sends one query parameter to an in-process
provider. A fresh read starts a session and discovers the contract each time. A reused read keeps the session and its
binding. The benchmark checks a read in each arm and the sum of the values in every batch.

Compare the same current-label contract before and after the feature. A third arm asks for `Precipitation amount` after
the publisher renames it to `Accumulated precipitation` and lists the earlier label. Each arm runs 12 batches of 2,000
reads. The runner rotates which arm starts first and discards three warmup batches. It reports the median time per read
across the remaining batches.

Compile the runtime at `b8100fb` and the runtime with earlier labels, then pass both compiled entry points to the script.
For example, from the checkout with the feature:

```sh
work=$(mktemp -d)
mkdir "$work/base"
git archive b8100fb src | tar -x -C "$work/base"
for arm in base head; do
  source="$work/base/src"
  if [ "$arm" = head ]; then source=src; fi
  pnpm exec tsc --ignoreConfig --strict --skipLibCheck --module Node16 --target ES2023 \
    --rootDir "$source" --outDir "$work/$arm/out" "$source/index.ts"
done
node dev_docs/research/2027-01-01-earlier-label-read-time/references/measure.mjs \
  "$work/base/out/index.js" "$work/head/out/index.js"
```

The fixture has one small reply schema and runs entirely in-process. Large contracts and mobile devices need separate
measurements.

## Result

Median microseconds per read on Node 24.5.0:

| Session | Base, current label | New, current label | New, earlier label |
| ------- | ------------------: | -----------------: | -----------------: |
| Fresh   |               34.97 |              33.22 |              32.47 |
| Reused  |               16.60 |              16.71 |              16.47 |

The earlier-label arm took roughly the same time as the current-label arm in this run.
