"""Compare snapshots of one OpenAPI document, oldest first, and say whether `info.version` moved with it.

Needs PyYAML. Pass the snapshots in order. A contract counts as changed if a GET operation or a property
of a component schema or a 200 JSON reply was added, removed or given another type. It does not follow a
`$ref`, so in a document split across files it sees only the operations. It also misses a reply whose root
changes type, or that is added or removed, when no property changes with it.
"""
import json
import sys

import yaml


def properties(node, path, found):
    if not isinstance(node, dict):
        return
    for name, field in (node.get("properties") or {}).items():
        if isinstance(field, dict):
            kinds = [key for key in ("allOf", "anyOf", "oneOf") if key in field]
            found[f"{path}.{name}"] = json.dumps(field.get("$ref") or field.get("type") or kinds)
            properties(field, f"{path}.{name}", found)
    for key in ("items", "additionalProperties"):
        properties(node.get(key), path + "[]", found)
    for key in ("allOf", "anyOf", "oneOf"):
        for part in node.get(key) or []:
            properties(part, path, found)


def contract(path):
    text = open(path, "rb").read()
    doc = json.loads(text) if text[:1] == b"{" else yaml.load(text, Loader=yaml.CSafeLoader)
    found, operations = {}, set()
    for name, schema in ((doc.get("components") or {}).get("schemas") or {}).items():
        properties(schema, "#" + name, found)
    for route, item in doc["paths"].items():
        if "get" not in item:
            continue
        operations.add(item["get"].get("operationId") or route)
        replies = item["get"].get("responses") or {}
        for media, content in ((replies.get("200", replies.get(200)) or {}).get("content") or {}).items():
            if "json" in media:
                properties(content.get("schema"), "GET " + route, found)
    return doc["info"]["version"], found, operations


snapshots = [contract(path) for path in sys.argv[1:]]
total = dict.fromkeys(["steps", "changed", "changed, same version", "added", "removed", "retyped"], 0)
for (old_version, old, old_ops), (version, new, ops) in zip(snapshots, snapshots[1:]):
    changed = old != new or old_ops != ops
    total["steps"] += 1
    total["changed"] += changed
    total["changed, same version"] += changed and old_version == version
    total["added"] += len(new.keys() - old.keys())
    total["removed"] += len(old.keys() - new.keys())
    total["retyped"] += sum(new[key] != old[key] for key in old.keys() & new.keys())
print(json.dumps({"versions": len({version for version, _, _ in snapshots}), **total}))
