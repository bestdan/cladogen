"""Count the kinds of field that public APIs return, and what stands in the way of reading them.

Needs PyYAML. Pass the documents as arguments. On 2026-12-25 they came from:
  https://raw.githubusercontent.com/github/rest-api-description/main/descriptions/api.github.com/api.github.com.json
  https://raw.githubusercontent.com/stripe/openapi/master/openapi/spec3.json
  https://api.weather.gov/openapi.json
  https://api-engineering.nyc3.cdn.digitaloceanspaces.com/spec-ci/DigitalOcean-public.v2.yaml
  https://raw.githubusercontent.com/twilio/twilio-oai/main/spec/json/twilio_api_v2010.json

Each field definition that a GET operation's 200 reply can reach counts once, however many replies
share it. Any JSON media type counts, although Cladogen reads only `application/json`. A field is "only" behind an obstacle if every route to it passes one.
"""
import hashlib
import json
import sys
from collections import Counter
from concurrent.futures import ProcessPoolExecutor

import yaml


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


def kind(schema):
    types = schema.get("type")
    types = [t for t in (types if isinstance(types, list) else [types]) if t != "null"]
    name = types[0] if len(types) == 1 else None
    if name in ("number", "integer"):
        return "number"
    if name == "boolean":
        return "boolean"
    listed = "enum" in schema or "const" in schema
    values = schema.get("enum") or [schema.get("const", 0)]
    if name is None and all(isinstance(v, (str, type(None))) for v in values):
        name = "string"
    if name != "string":
        return "other"
    if listed:
        return "listed text"
    return "date" if schema.get("format") in ("date", "date-time") else "free text"


def count(path):
    text = open(path, "rb").read()
    doc = json.loads(text) if path.endswith(".json") else yaml.load(
        text, Loader=getattr(yaml, "CSafeLoader", yaml.SafeLoader)
    )
    todo, seen, fields = [], set(), {}
    gets = plain = 0
    for item in doc["paths"].values():
        replies = item.get("get", {}).get("responses", {})
        reply, followed = resolve(doc, replies.get("200", replies.get(200, {})))
        gets += "get" in item
        plain += "schema" in (reply.get("content") or {}).get("application/json", {})
        for media, content in (reply.get("content") or {}).items():
            if "json" in media and "schema" in content:
                todo.append((content["schema"], (False, False, followed), None))
    while todo:
        # `field` is the outermost schema of the field, or None for a whole reply.
        raw, (in_list, composed, referred), field = todo.pop()
        schema, followed = resolve(doc, raw)
        flags = (in_list, composed, referred or followed)
        if not isinstance(schema, dict) or (id(raw), id(field), flags) in seen:
            continue
        seen.add((id(raw), id(field), flags))
        below = [(node, flags, node) for node in (schema.get("properties") or {}).values()]
        extra = schema.get("additionalProperties")
        if isinstance(extra, dict):
            below.append((extra, (in_list, True, flags[2]), extra))
        if isinstance(schema.get("items"), dict):
            below.append((schema["items"], (True, composed, flags[2]), schema["items"]))
        parts = [(k, p) for k in ("allOf", "anyOf", "oneOf") for p in schema.get(k) or []]
        parts = [(k, p) for k, p in parts if p.get("type") != "null"]
        # One schema beside null only says that the value is optional.
        optional = len(parts) == 1 and parts[0][0] != "allOf"
        below += [(p, (in_list, composed or not optional, flags[2]), field) for _, p in parts]
        todo += below
        if field is not None and not below and schema.get("type") not in ("object", "array"):
            stated = [field, resolve(doc, field)[0], schema]
            entry = fields.setdefault(id(field), {"kinds": set(), "routes": set(), "at": stated})
            entry["kinds"].add(kind(schema))
            entry["routes"].add(flags)
    kinds = Counter(
        next(iter(f["kinds"])) if len(f["kinds"]) == 1 else "mixed" for f in fields.values()
    )
    numbers = [f for f in fields.values() if "number" in f["kinds"]]
    only = [sum(all(r[i] for r in f["routes"]) for f in fields.values()) for i in range(3)]
    # The share readable if every field had a label, and every number a unit. References are taken as filled in.
    steps, reach, plain_kinds = {}, {}, set()
    for name, more in (
        ("numbers", {"number"}),
        ("+ listed text", {"listed text"}),
        ("+ dates and booleans", {"date", "boolean"}),
        ("+ free text", {"free text"}),
    ):
        plain_kinds |= more
        steps[name] = set(plain_kinds)
    for name, allowed in steps.items():
        fit = [f for f in fields.values() if f["kinds"] <= allowed]
        outside = sum(any(not r[0] and not r[1] for r in f["routes"]) for f in fit)
        lists = sum(any(not r[1] for r in f["routes"]) for f in fit)
        reach[name] = " / ".join(f"{100 * n / len(fields):.0f}%" for n in (outside, lists))
    return {
        "document": doc["info"]["title"],
        "version": doc["info"]["version"],
        "sha256": hashlib.sha256(text).hexdigest()[:12],
        "GET operations": gets,
        "with an application/json reply": plain,
        "fields": len(fields),
        "titled": sum(any(s.get("title") for s in f["at"]) for f in fields.values()),
        "numbers": len(numbers),
        "titled listed text": sum(
            any(s.get("title") for s in f["at"]) and "listed text" in f["kinds"] for f in fields.values()
        ),
        "with a unit": sum(
            any("x-unit" in s or str(s.get("description", "")).startswith("Unit: ") for s in f["at"])
            for f in numbers
        ),
        **{k: f"{100 * n / len(fields):.0f}%" for k, n in kinds.most_common()},
        **{
            f"only {name}": f"{100 * n / len(fields):.0f}%"
            for name, n in zip(["in a list", "in a composition or map", "behind a $ref"], only)
        },
        "readable without / with lists": reach,
    }


if __name__ == "__main__":
    with ProcessPoolExecutor() as pool:
        for result in pool.map(count, sys.argv[1:]):
            print(json.dumps(result))
