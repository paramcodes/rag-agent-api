import os
import uuid
import numpy as np
from fastapi import FastAPI, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel
import umap
import hdbscan
import google.generativeai as genai

app = FastAPI(title="RAPTOR Service")

# Init Gemini once at startup
genai.configure(api_key=os.environ["GEMINI_API_KEY"])
gemini = genai.GenerativeModel("gemini-2.0-flash")

# ── Request/Response models ──────────────────────────────────────────

class RaptorRequest(BaseModel):
    chunks: list[dict]   # list of { text, embedding, sourceType, sourceName, metadata }
    source_name: str

class TreeNode(BaseModel):
    id: str
    text: str
    embedding: list[float]
    level: int
    cluster_id: str | None
    source_type: str
    source_name: str
    metadata: dict

# ── Health ───────────────────────────────────────────────────────────

@app.get("/health")
def health():
    return {"status": "ok", "service": "raptor"}

# ── Core RAPTOR logic ────────────────────────────────────────────────

def reduce_dimensions(embeddings: np.ndarray, n_components: int = 10) -> np.ndarray:
    """
    UMAP: compress high-dimensional vectors into lower dimensions.
    Why 10? High enough to preserve structure, low enough for HDBSCAN to work.
    For very small sets (<= 10 chunks) we skip UMAP — not enough data.
    """
    if len(embeddings) <= 10:
        return embeddings

    n_neighbors = min(15, len(embeddings) - 1)

    reducer = umap.UMAP(
        n_components=n_components,
        n_neighbors=n_neighbors,
        min_dist=0.0,          # allow tight clusters
        metric='cosine',       # same metric as our vector search
        random_state=42,       # reproducible results
    )
    return reducer.fit_transform(embeddings)


def cluster_embeddings(reduced: np.ndarray) -> np.ndarray:
    """
    HDBSCAN: find clusters of semantically similar chunks.
    Returns array of cluster labels.
    -1 means noise (chunk doesn't belong to any cluster).
    """
    min_cluster_size = max(2, len(reduced) // 10)  # at least 2, scales with input

    clusterer = hdbscan.HDBSCAN(
        min_cluster_size=min_cluster_size,
        metric='euclidean',        # on UMAP-reduced space
        cluster_selection_method='eom',  # excess of mass — better for RAG
    )
    clusterer.fit(reduced)
    return clusterer.labels_


def summarize_cluster(texts: list[str], level: int) -> str:
    """
    Ask Gemini to summarize a cluster of chunks into one coherent paragraph.
    The prompt changes based on level — higher levels need more abstract summaries.
    """
    joined = "\n\n---\n\n".join(texts)

    if level == 0:
        prompt = f"""Summarize the following related text passages into a single coherent paragraph.
Preserve all key facts, concepts, and relationships. Be comprehensive but concise.

PASSAGES:
{joined}

SUMMARY:"""
    else:
        prompt = f"""You are building a high-level understanding of a document.
Synthesize the following summaries into a single abstract overview.
Focus on themes, patterns, and high-level concepts rather than specific details.

SUMMARIES:
{joined}

SYNTHESIS:"""

    response = gemini.generate_content(prompt)
    return response.text.strip()


def mean_pool(embeddings: list[list[float]]) -> list[float]:
    """Average multiple embeddings into one. Used for cluster representative vectors."""
    arr = np.array(embeddings)
    return arr.mean(axis=0).tolist()


async def build_raptor_level(
    nodes: list[dict],
    level: int,
    source_type: str,
    source_name: str,
) -> tuple[list[dict], list[dict]]:
    """
    One level of RAPTOR tree construction.
    Takes current nodes, clusters them, summarizes each cluster.
    Returns (summary_nodes, all_nodes_with_cluster_ids_updated).
    """
    if len(nodes) < 2:
        # Can't cluster a single node — it's already the root
        return [], nodes

    embeddings = np.array([n["embedding"] for n in nodes])

    # Step 1: UMAP
    reduced = reduce_dimensions(embeddings)

    # Step 2: HDBSCAN
    labels = cluster_embeddings(reduced)
    unique_labels = set(labels)

    print(f"Level {level}: {len(nodes)} nodes → {len(unique_labels)} clusters")

    # Attach cluster labels to nodes
    for i, node in enumerate(nodes):
        node["cluster_id"] = str(labels[i]) if labels[i] != -1 else None

    # Step 3: Summarize each cluster
    summary_nodes = []

    for label in unique_labels:
        if label == -1:
            # Noise nodes — keep as-is, no summary parent
            continue

        cluster_nodes = [n for n, l in zip(nodes, labels) if l == label]
        cluster_texts = [n["text"] for n in cluster_nodes]
        cluster_embeddings_list = [n["embedding"] for n in cluster_nodes]

        print(f"  Summarizing cluster {label} ({len(cluster_nodes)} nodes)...")

        # Summarize
        summary_text = summarize_cluster(cluster_texts, level)

        # The summary node's embedding = mean of its children's embeddings
        # (we'll get a proper embedding from Jina via the TypeScript side)
        # For now use mean pool as placeholder
        summary_embedding = mean_pool(cluster_embeddings_list)

        summary_node = {
            "id": str(uuid.uuid4()),
            "text": summary_text,
            "embedding": summary_embedding,
            "level": level + 1,
            "cluster_id": f"summary_{label}",
            "source_type": source_type,
            "source_name": source_name,
            "metadata": {
                "child_count": len(cluster_nodes),
                "child_ids": [n["id"] for n in cluster_nodes],
                "is_summary": True,
            }
        }
        summary_nodes.append(summary_node)

    return summary_nodes, nodes


# ── Main endpoint ─────────────────────────────────────────────────────

@app.post("/build-tree")
async def build_tree(req: RaptorRequest):
    """
    Takes embedded leaf chunks, builds the full RAPTOR tree.
    Returns ALL nodes (leaves + all summary levels) ready to store.
    """
    print(f"Building RAPTOR tree for {req.source_name} with {len(req.chunks)} chunks")

    # Assign IDs to leaf nodes (level 0)
    all_nodes = []
    current_level_nodes = []

    for chunk in req.chunks:
        node = {
            "id": str(uuid.uuid4()),
            "text": chunk["text"],
            "embedding": chunk["embedding"],
            "level": 0,
            "cluster_id": None,
            "source_type": chunk["sourceType"],
            "source_name": chunk["sourceName"],
            "metadata": chunk.get("metadata", {}),
        }
        current_level_nodes.append(node)
        all_nodes.append(node)

    # Build tree level by level until we can't cluster anymore
    MAX_LEVELS = 3  # avoid infinite loops
    level = 0

    while level < MAX_LEVELS and len(current_level_nodes) >= 2:
        summary_nodes, updated_nodes = await build_raptor_level(
            current_level_nodes,
            level,
            req.chunks[0]["sourceType"],
            req.source_name,
        )

        # Update the leaf/previous nodes with their cluster assignments
        # (build_raptor_level mutates nodes in place for cluster_id)

        if len(summary_nodes) == 0:
            print(f"No summaries at level {level}, stopping")
            break

        # Add summary nodes to our full collection
        all_nodes.extend(summary_nodes)

        # Next iteration clusters the summaries
        current_level_nodes = summary_nodes
        level += 1

        print(f"Level {level} complete: {len(summary_nodes)} summary nodes")

        # If we're down to 1 summary, we have our root — done
        if len(summary_nodes) == 1:
            break

    print(f"RAPTOR tree complete: {len(all_nodes)} total nodes across {level + 1} levels")

    return JSONResponse({
        "source_name": req.source_name,
        "total_nodes": len(all_nodes),
        "levels": level + 1,
        "nodes": all_nodes,
    })