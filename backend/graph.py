import math
from collections import Counter, defaultdict

import networkx as nx
import numpy as np
from skimage.color import deltaE_ciede2000

from .colors import hex_lab
from .groups import group_dict

PAGERANK_MIN_PHOTOS = 30
MAX_NEIGHBORS = 18


def node(kind, key):
    return kind, key


def mood_names(photos):
    names = {}
    for photo in photos:
        for mood in photo.moods:
            names.setdefault(mood.casefold(), mood)
    return names


def build_graph(photos, areas, groups, moods):
    graph = nx.DiGraph()
    links = []
    counts = Counter()
    for photo in photos:
        origin = node("photo", photo.id)
        graph.add_node(origin, label=photo.title)
        linked = {node("color", key): share for key, share in areas.get(photo.id, {}).items()}
        linked.update({node("mood", value.casefold()): 1 for value in photo.moods})
        if photo.category:
            linked[node("category", photo.category.casefold())] = 1
            graph.add_node(node("category", photo.category.casefold()), label=photo.category)
        counts.update(linked.keys())
        links.extend((origin, target, weight) for target, weight in linked.items())

    color_ids = list(groups)
    if color_ids:
        labs = hex_lab([groups[key].hex for key in color_ids])
        for i, left in enumerate(color_ids):
            graph.add_node(node("color", left), label=groups[left].hex)
            if i + 1 == len(labs):
                continue
            distances = deltaE_ciede2000(labs[i:i + 1], labs[i + 1:])
            for offset in np.flatnonzero(distances < 20):
                right = color_ids[i + 1 + offset]
                links.append((node("color", left), node("color", right), math.exp(-distances[offset] / 10)))
    for key, name in moods.items():
        graph.add_node(node("mood", key), label=name)

    idf = {key: math.log((1 + len(photos)) / (1 + frequency)) + 1 for key, frequency in counts.items()}
    for left, right, strength in links:
        graph.add_edge(left, right, weight=strength * idf.get(right, 1), strength=strength)
        graph.add_edge(right, left, weight=strength * idf.get(left, 1), strength=strength)
    return graph


def direct_photo_score(left, right, labs):
    left_moods = {value.casefold() for value in left.moods}
    right_moods = {value.casefold() for value in right.moods}
    union = left_moods | right_moods
    mood_score = len(left_moods & right_moods) / len(union) if union else 0
    distances = deltaE_ciede2000(labs[left.id][:, None, :], labs[right.id][None, :, :])
    weights = np.where(distances < 20, np.exp(-distances / 10), 0)
    left_score = weights.max(axis=1) @ [color.share for color in left.colors]
    right_score = weights.max(axis=0) @ [color.share for color in right.colors]
    return float(0.75 * (left_score + right_score) / 2 + 0.25 * mood_score)


def explanation(photo, origin, seed, areas, groups, labs, graph):
    if seed[0] == "mood" and any(mood.casefold() == seed[1] for mood in photo.moods):
        return ["Feeling: " + graph.nodes[seed]["label"]]
    reasons = []
    if origin:
        shared_moods = [mood for mood in photo.moods if mood.casefold() in {m.casefold() for m in origin.moods}]
        if shared_moods:
            reasons.append("Shared feeling: " + ", ".join(shared_moods))
        a, b = areas.get(origin.id, {}), areas.get(photo.id, {})
        colors = sorted(a.keys() & b.keys(), key=lambda key: (-min(a[key], b[key]), groups[key].ordinal))
        if colors:
            reasons.append("Shared colors: " + ", ".join(groups[key].hex for key in colors[:3]))
        else:
            distances = deltaE_ciede2000(labs[origin.id][:, None, :], labs[photo.id][None, :, :])
            i, j = np.unravel_index(np.argmin(distances), distances.shape)
            if distances[i, j] < 20:
                reasons.append(f"Nearby colors: {origin.colors[i].hex} and {photo.colors[j].hex}")
        if origin.category and origin.category.casefold() == photo.category.casefold():
            reasons.append("Shared category: " + photo.category)
    if reasons:
        return reasons
    path = nx.shortest_path(graph, seed, node("photo", photo.id),
                            weight=lambda _a, _b, attrs: 1 / max(attrs["strength"], 0.001))
    bridges = [graph.nodes[item]["label"] for item in path[1:-1] if item[0] in {"mood", "color", "category"}]
    return ["Connected through " + ", ".join(dict.fromkeys(bridges))] if bridges else ["Connected in your journal"]


def related(photos, areas, groups, seed, family=None):
    moods = mood_names(photos)
    lookup = {photo.id: photo for photo in photos}
    graph = build_graph(photos, areas, groups, moods)
    if seed not in graph:
        return None
    origin = lookup.get(seed[1]) if seed[0] == "photo" else None
    labs = {photo.id: hex_lab([color.hex for color in photo.colors]) for photo in photos}
    mode = "pagerank" if len(photos) >= PAGERANK_MIN_PHOTOS else "direct"
    rankings = {}
    if mode == "pagerank":
        weights = nx.pagerank(graph, personalization={seed: 1}, dangling={seed: 1}, max_iter=300, tol=1e-9)
        rankings = {photo.id: weights[node("photo", photo.id)] for photo in photos}
    elif origin:
        rankings = {photo.id: direct_photo_score(origin, photo, labs) for photo in photos if photo.id != origin.id}
    else:
        rankings = {photo.id: 1 for photo in photos if any(mood.casefold() == seed[1] for mood in photo.moods)}
    candidates = [photo for photo in photos if photo is not origin and rankings.get(photo.id, 0) > 1e-10
                  and (not family or any(groups[key].family == family for key in areas.get(photo.id, {})))]
    candidates.sort(key=lambda photo: -rankings[photo.id])
    results = candidates[:MAX_NEIGHBORS]
    highest = rankings[results[0].id] if results else 1
    matches = []
    for photo in results:
        matches.append({
            "id": photo.id, "title": photo.title, "score": rankings[photo.id] / highest,
            "reasons": explanation(photo, origin, seed, areas, groups, labs, graph),
        })
    edges = []
    for index, photo in enumerate(results):
        similarities = [(direct_photo_score(photo, other, labs), other.id) for other in results[index + 1:]]
        for score, other_id in sorted(similarities, reverse=True)[:2]:
            if score >= 0.28:
                edges.append({"left": photo.id, "right": other_id, "score": score})
    return {
        "seed": {"kind": seed[0], "id": seed[1], "title": graph.nodes[seed]["label"]},
        "mode": mode, "matches": matches, "edges": edges,
    }


def dictionary(photos, areas, groups):
    totals = defaultdict(Counter)
    counts = defaultdict(Counter)
    names = mood_names(photos)
    for photo in photos:
        shares = areas.get(photo.id, {})
        for mood in {value.casefold() for value in photo.moods}:
            totals[mood].update(shares)
            counts[mood].update(shares.keys())
    return [{
        "mood": names[mood], "colors": [{**group_dict(groups[key]), "photos": counts[mood][key], "area": area}
                                      for key, area in totals[mood].most_common(6)],
    } for mood in sorted(totals)]
