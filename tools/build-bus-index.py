"""Build from downloaded https://www.abhibus.com/bus-routes-sitemapN.xml files.
Pass all route XML files as arguments. No network access is needed.
"""
from collections import defaultdict
from pathlib import Path
import gzip
import re
import sys

root = Path(__file__).resolve().parents[1]
routes = {}
for file in sorted(sys.argv[1:]):
    xml = Path(file).read_text()
    for number, slug in re.findall(r'/buses/([0-9]+)/([a-zA-Z0-9-]+)<', xml):
        routes[slug.lower()] = number + '/' + slug

if not routes:
    raise SystemExit('Provide the route sitemap files')
# Only suggest multi-word places that occur on both sides of a route.
simple = set()
for slug in routes:
    if slug.count('-') == 1:
        simple.update(slug.split('-'))
origins, destinations = set(), set()
parts = defaultdict(list)
for slug, path in sorted(routes.items()):
    parts[slug[0]].append(path + '\n')
    if '-' not in slug:
        continue
    first, rest = slug.split('-', 1)
    if first in simple:
        destinations.add(rest)
    rest, last = slug.rsplit('-', 1)
    if last in simple:
        origins.add(rest)

places = sorted({name.replace('-', ' ').title() for name in simple | (origins & destinations)
                 if re.fullmatch('[a-z0-9]+(-[a-z0-9]+)*', name)
                 and 2 <= len(name) <= 80 and not name.isdigit()})
(root / 'public/bus-places.txt').write_text('\n'.join(places) + '\n')
folder = root / 'server/bus-index'
folder.mkdir(exist_ok=True)
for key, lines in parts.items():
    (folder / (key + '.gz')).write_bytes(gzip.compress(''.join(lines).encode(), compresslevel=6, mtime=0))
print(len(routes), 'route slugs,', len(places), 'place suggestions')
