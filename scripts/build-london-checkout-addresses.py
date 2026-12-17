#!/usr/bin/env python3
# /// script
# requires-python = ">=3.11"
# dependencies = ["osmium==4.3.2"]
# ///
"""Build the public postcode suggestion index from a Geofabrik London PBF."""

import argparse
from collections import defaultdict
from datetime import datetime
from hashlib import file_digest
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory
import unicodedata

import osmium


SOURCE = "https://download.geofabrik.de/europe/united-kingdom/england/greater-london-latest.osm.pbf"
DEFAULT_OUTPUT = Path(__file__).resolve().parents[1] / "public/data/checkout-addresses"
POSTCODE = re.compile(r"(?:GIR0AA|[A-Z]{1,2}[0-9][A-Z0-9]?[0-9][A-Z]{2})")
EMBEDDED_POSTCODE = re.compile(r"\b(?:GIR\s*0AA|[A-Z]{1,2}[0-9][A-Z0-9]?\s*[0-9][A-Z]{2})\b", re.I)
SHARD_NAME = re.compile(r"(?:gir|[a-z]{1,2}[0-9][a-z0-9]?)\.json")
UNIT_LABEL = re.compile(r"^(?:flat|unit|apartment|suite|room)\b", re.I)
MAX_RESULTS = 100
MAX_ADDRESS_LENGTH = 180
MAX_SHARD_BYTES = 5 * 1024 * 1024
MAX_TOTAL_BYTES = 20 * 1024 * 1024
# This postcode is part of the private in-person collection address. Do not
# publish it through the public postcode suggestion endpoint; delivery users
# can still enter an address manually.
PRIVATE_PICKUP_POSTCODES = {"WC2N5EJ"}


def address_part(value):
    cleaned = unicodedata.normalize("NFC", " ".join(value.split())).strip(", ")
    if any(unicodedata.category(char).startswith("C") for char in cleaned):
        return ""
    if any(char in cleaned for char in ";|<>") or EMBEDDED_POSTCODE.search(cleaned):
        return ""
    return cleaned


class Premises:
    def __init__(self):
        self.by_postcode = defaultdict(dict)

    def read_address(self, element):
        tags = element.tags
        postcode = "".join(tags.get("addr:postcode", "").upper().split())
        if postcode in PRIVATE_PICKUP_POSTCODES or not POSTCODE.fullmatch(postcode) or tags.get("addr:interpolation"):
            return
        country = tags.get("addr:country", "").upper().strip()
        if country and country not in {"GB", "UK", "GBR", "UNITED KINGDOM", "ENGLAND"}:
            return

        street = address_part(tags.get("addr:street", ""))
        raw_number = tags.get("addr:housenumber", "")
        number = address_part(raw_number)
        premise = number or address_part(tags.get("addr:housename", ""))
        raw_unit = tags.get("addr:unit", "")
        unit = address_part(raw_unit)
        if not street or not premise or (raw_number.strip() and not number) or (raw_unit.strip() and not unit):
            return

        address = f"{number} {street}" if number else f"{premise}, {street}"
        if unit:
            address = f"{unit if UNIT_LABEL.match(unit) else 'Unit ' + unit}, {address}"
        address = f"{address}, {postcode[:-3]} {postcode[-3:]}"
        if len(address) > MAX_ADDRESS_LENGTH:
            return

        # Nodes, ways and relations may each repeat a single physical address.
        identity = address.casefold()
        current = self.by_postcode[postcode].get(identity)
        if current is None or address < current:
            self.by_postcode[postcode][identity] = address


def write_shards(premises, staging):
    shards = defaultdict(dict)
    for postcode, candidates in sorted(premises.by_postcode.items()):
        addresses = [candidates[key] for key in sorted(candidates)[:MAX_RESULTS]]
        shards[postcode[:-3].lower()][postcode] = addresses
    if not shards:
        raise ValueError("The input contained no explicitly tagged premises")

    largest = 0
    total = 0
    for outcode, data in sorted(shards.items()):
        payload = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode() + b"\n"
        size = len(payload)
        if size > MAX_SHARD_BYTES:
            raise ValueError(f"Shard {outcode} exceeds {MAX_SHARD_BYTES} bytes")
        largest = max(largest, size)
        total += size
        (staging / f"{outcode}.json").write_bytes(payload)
    if total > MAX_TOTAL_BYTES:
        raise ValueError(f"Generated files exceed {MAX_TOTAL_BYTES} bytes")

    return {
        "shards": len(shards),
        "postcodes": sum(map(len, shards.values())),
        "premises": sum(len(values) for data in shards.values() for values in data.values()),
        "postcodes_at_limit": sum(len(candidates) > MAX_RESULTS for candidates in premises.by_postcode.values()),
        "total_bytes": total,
        "largest_shard_bytes": largest,
    }


def write_readme(staging, timestamp, digest, summary):
    shards = "\n".join(f"./{path.name}" for path in sorted(staging.glob("*.json")))
    details = (
        "Greater London OpenStreetMap postcode suggestions\n"
        "\n"
        "© OpenStreetMap contributors\n"
        "https://www.openstreetmap.org/copyright\n"
        "\n"
        "The complete adapted database is the set of all JSON files in this\n"
        "directory. It is available under the Open Database License (ODbL) 1.0.\n"
        "https://opendatacommons.org/licenses/odbl/1-0/\n"
        "Individual records are subject to the Database Contents License 1.0.\n"
        "https://opendatacommons.org/licenses/dbcl/1-0/\n"
        "\n"
        f"Source: Geofabrik Greater London, {SOURCE}\n"
        f"OSM replication timestamp (UTC): {timestamp}\n"
        f"Source file SHA-256: {digest}\n"
        "\n"
        "Each filename is the lowercase outward postcode. Its compact JSON object\n"
        "maps full uppercase postcodes without spaces to lists of formatted premises.\n"
        f"Each list contains up to {MAX_RESULTS} distinct results in deterministic order.\n"
        f"This snapshot has {summary['premises']:,} suggestions across\n"
        f"{summary['postcodes']:,} postcodes and {summary['shards']} shards.\n"
        "The private in-person collection postcode is intentionally omitted.\n"
        "\n"
        "The source contains only OpenStreetMap records. We use explicitly tagged\n"
        "house numbers or names with street and postcode. Unit IDs are included when\n"
        "separately tagged. Interpolation, business names without premise tags and\n"
        "postcodes alone are excluded. OpenStreetMap coverage varies by street and\n"
        "building, especially for flats. Use manual entry when a premise is missing.\n"
        "\n"
        "To regenerate from the repository root, download the source PBF and verify\n"
        "it against Geofabrik's published .md5 sidecar. Then run:\n"
        "  uv run scripts/build-london-checkout-addresses.py /path/to/greater-london.osm.pbf\n"
        "Repeat with the same PBF and pinned Osmium version for byte-identical output.\n"
        "\n"
        "Files in the complete adapted database (paths relative to this notice):\n"
        f"{shards}\n"
    )
    (staging / "README.txt").write_text(details, encoding="utf-8", newline="\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Local Geofabrik Greater London OSM PBF")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args()

    reader = osmium.io.Reader(str(args.source))
    try:
        timestamp = reader.header().get("osmosis_replication_timestamp")
    finally:
        reader.close()
    if not timestamp or datetime.fromisoformat(timestamp).utcoffset() is None:
        raise ValueError("The source PBF has no UTC replication timestamp")
    with args.source.open("rb") as source:
        digest = file_digest(source, "sha256").hexdigest()

    premises = Premises()
    records = osmium.FileProcessor(str(args.source))
    records.with_filter(osmium.filter.KeyFilter("addr:postcode"))
    records.with_filter(osmium.filter.KeyFilter("addr:street"))
    for record in records:
        premises.read_address(record)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=args.output.parent) as temp:
        staging = Path(temp)
        summary = write_shards(premises, staging)
        write_readme(staging, timestamp, digest, summary)
        args.output.mkdir(exist_ok=True)
        active = {path.name for path in staging.iterdir()}
        for shard in sorted(staging.glob("*.json")):
            shard.replace(args.output / shard.name)
        for old in args.output.iterdir():
            if SHARD_NAME.fullmatch(old.name) and old.name not in active:
                old.unlink()
        (staging / "README.txt").replace(args.output / "README.txt")
    print(json.dumps({"timestamp": timestamp, "source_sha256": digest, **summary}))


if __name__ == "__main__":
    main()
