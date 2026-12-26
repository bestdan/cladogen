"""Describe the free text that public APIs return: what may be null, and what declares a format.

Standard library only. Pass the pinned documents as arguments. `documents.json` in
dev_docs/research/experiments/public-apis lists them, and run.mjs there downloads them into .cache.
DigitalOcean's has to be unpacked first with gunzip.

It walks the documents as count-fields.py does: each field definition that a GET operation's 200 JSON
reply can reach counts once. Free text is a string with no list, whose format is not `date` or `date-time`. A
string counts however it is composed, but not if the field may also be an object or an array. So the count
describes what the APIs return, not what the design would read.
"""
import json
import sys
from collections import Counter

DATES = ("date", "date-time")
AMOUNTS = ("int32", "int64", "uint64", "float", "double", "decimal")


def resolve(doc, node):
    followed = False
    while isinstance(node, dict) and isinstance(node.get("$ref"), str):
        followed = True
        found = doc
        for key in node["$ref"].removeprefix("#/").split("/"):
            key = key.replace("~1", "/").replace("~0", "~")
            found = found[int(key)] if isinstance(found, list) else found.get(key, {})
        node = found
    return node, followed


def types(schema):
    found = schema.get("type")
    return found if isinstance(found, list) else [found]


def free(schema):
    named = [t for t in types(schema) if t != "null"]
    listed = "enum" in schema or "const" in schema
    return named == ["string"] and not listed and schema.get("format") not in DATES


def describe(path):
    with open(path, encoding="utf-8") as file:
        doc = json.load(file)
    todo, seen, fields = [], set(), {}
    replies = referring = 0
    for item in doc["paths"].values():
        reply, referred = resolve(doc, item.get("get", {}).get("responses", {}).get("200", {}))
        content = (reply.get("content") or {}).items()
        schemas = [media["schema"] for name, media in content if "json" in name and "schema" in media]
        replies += bool(schemas)
        referring += bool(schemas) and (referred or '"$ref"' in json.dumps(schemas))
        todo += [(schema, None, False) for schema in schemas]
    while todo:
        # `field` is the outermost schema of the field, or None for a whole reply.
        raw, field, null = todo.pop()
        schema, _ = resolve(doc, raw)
        if not isinstance(schema, dict) or (id(raw), id(field), null) in seen:
            continue
        seen.add((id(raw), id(field), null))
        null = null or "null" in types(schema) or schema.get("nullable") is True
        inside = list((schema.get("properties") or {}).values())
        inside += [schema[k] for k in ("additionalProperties", "items") if isinstance(schema.get(k), dict)]
        parts = [p for k in ("allOf", "anyOf", "oneOf") for p in schema.get(k) or []]
        optional = null or any(p.get("type") == "null" for p in parts)
        below = [(node, node, False) for node in inside]
        below += [(p, field, optional) for p in parts if p.get("type") != "null"]
        todo += below
        if field is not None and (inside or not below):
            entry = fields.setdefault(id(field), {"schemas": [], "null": False})
            entry["schemas"].append(schema)
            entry["null"] |= null
    text = [f for f in fields.values() if all(free(s) for s in f["schemas"])]
    formats = [next((s["format"] for s in f["schemas"] if "format" in s), None) for f in text]
    plain = [f for f, name in zip(text, formats) if name is None]
    share = lambda found: f"{100 * len(found) / len(text):.0f}%"
    return {
        "document": doc["info"]["title"],
        "GET replies": replies,
        "with a $ref": referring,
        "free text fields": len(text),
        "may be null": share([f for f in text if f["null"]]),
        "no format": share(plain),
        "no format, never null": share([f for f in plain if not f["null"]]),
        "amount formats": sum(name in AMOUNTS for name in formats),
        "formats": dict(Counter(name for name in formats if name).most_common()),
    }


if __name__ == "__main__":
    for document in sys.argv[1:]:
        print(json.dumps(describe(document)))
